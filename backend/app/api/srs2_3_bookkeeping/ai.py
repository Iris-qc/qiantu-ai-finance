"""AI 模块：自然语言 / 语音 / 图片识别只生成草稿；确认后才写入正式账单。

外部服务未配置时：自然语言走明确标注的本地演示解析；语音、图片返回"未配置"提示。
任何草稿的失败、取消或字段缺失都不会改变正式账单、资产和预算。
"""
from fastapi import APIRouter, Depends, UploadFile
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from ...core.config import get_settings
from ...core.deps import get_current_user, get_db
from ...core.errors import biz_error, not_found, unconfigured
from ...models import AiChatMessage, AiChatSession, Bill, User
from ...schemas.srs2_3_bookkeeping.ai import (AdviceIn, AdviceOut, ChatMessageOut, ChatSessionDetailOut,
                          ChatSessionImportIn, ChatSessionOut, DraftConfirmIn, DraftConfirmOut,
                          DraftItem, NlParseIn, NlParseOut, OcrParseOut, SpeechParseOut)
from ...services import ai_advice, anomalies, budgets, parsing
from ...services.providers import ocr, speech
from ...services.providers.http_retry import ProviderError
from ...core import timeutil

router = APIRouter(prefix="/ai", tags=["ai"])

MAX_UPLOAD = 10 * 1024 * 1024  # 10MB


@router.post("/drafts/nl", response_model=NlParseOut)
def parse_nl(body: NlParseIn, user: User = Depends(get_current_user),
             db: Session = Depends(get_db)):
    try:
        mode, notice, items = parsing.parse_nl(db, user.id, body.text)
    except parsing.ParseFailure as e:
        raise biz_error("PARSE_FAILED", str(e))
    return NlParseOut(mode=mode, notice=notice, items=[DraftItem(**i) for i in items])


async def _read_upload(file: UploadFile) -> bytes:
    data = await file.read()
    if len(data) > MAX_UPLOAD:
        raise biz_error("FILE_TOO_LARGE", "文件不能超过 10MB")
    return data


@router.post("/drafts/speech", response_model=SpeechParseOut)
async def parse_speech(file: UploadFile, user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    s = get_settings()
    if not s.has_speech:
        raise unconfigured(
            "语音识别服务未配置（SPEECH_API_BASE_URL / SPEECH_API_KEY 为空）。"
            "请配置外部语音转写服务后重试，或使用自然语言/手动记账。"
        )
    audio = await _read_upload(file)
    try:
        transcript = speech.transcribe(s.speech_api_base_url, s.speech_api_key,
                                       s.speech_model, audio, filename=file.filename or "audio.webm",
                                       timeout=s.ai_timeout_seconds)
    except ProviderError as e:
        raise biz_error("AI_UNAVAILABLE", str(e), 503)
    except Exception as e:
        raise biz_error("SPEECH_FAILED", f"语音转写失败：{type(e).__name__}，建议手动记账", 502)
    try:
        mode, notice, items = parsing.parse_nl(db, user.id, transcript)
    except parsing.ParseFailure as e:
        raise biz_error("PARSE_FAILED", "语音识别到内容但没有有效消费信息，请重新录制或手动记账")
    return SpeechParseOut(mode=mode, transcript=transcript, items=[DraftItem(**i) for i in items],
                          notice="已调用外部语音转写服务。" + notice)


@router.post("/drafts/image", response_model=OcrParseOut)
async def parse_image(file: UploadFile, user: User = Depends(get_current_user),
                      db: Session = Depends(get_db)):
    s = get_settings()
    if not s.has_ocr:
        raise unconfigured(
            "图片识别服务未配置（OCR_API_BASE_URL / OCR_API_KEY 为空）。"
            "请配置外部 OCR 服务后重试，或使用自然语言/手动记账。"
        )
    data = await _read_upload(file)
    mime = file.content_type or "image/jpeg"
    if not mime.startswith("image/"):
        raise biz_error("BAD_IMAGE", "请上传图片文件（jpg/png/webp 等）")
    try:
        text = ocr.ocr_image(s.ocr_api_base_url, s.ocr_api_key, s.ocr_model,
                             data, mime=mime, timeout=s.ai_ocr_timeout_seconds)
    except ProviderError as e:
        raise biz_error("AI_UNAVAILABLE", str(e), 503)
    except Exception as e:
        raise biz_error("OCR_FAILED", f"图片识别失败：{type(e).__name__}，建议手动记账", 502)

    # 把用户「分类管理」里的分类名交给模型，只允许在其中选，避免出现系统里不存在的分类
    cats = parsing.load_categories(db, user.id)
    expense_names = [c.name for c in cats if c.kind == "expense"]
    try:
        text = ocr.ocr_image(s.ocr_api_base_url, s.ocr_api_key, s.ocr_model,
                             data, mime=mime, timeout=s.ai_ocr_timeout_seconds,
                             categories=expense_names)
    except ProviderError as e:
        raise biz_error("AI_UNAVAILABLE", str(e), 503)
    except Exception as e:
        raise biz_error("OCR_FAILED", f"图片识别失败：{type(e).__name__}，建议手动记账", 502)

    row = ocr.to_row(text)
    items = parsing.rows_to_items([row], cats, ticket_time=True) if row else []
    if items:
        mode = "external"
    else:
        # 没认出金额（或格式没按约定）：退回通用文本解析兜底，再不行就明确提示
        try:
            mode, _, items = parsing.parse_nl(db, user.id, text)
        except parsing.ParseFailure:
            raise biz_error("PARSE_FAILED", "这张图里没识别出消费金额，请换一张清晰的票据或手动录入")
    return OcrParseOut(mode=mode, ocr_text=text[:2000], items=[DraftItem(**i) for i in items],
                       notice="已调用外部识票模型（结果仍需你确认后保存）")


@router.post("/drafts/confirm", response_model=DraftConfirmOut, status_code=201)
def confirm_drafts(body: DraftConfirmIn, user: User = Depends(get_current_user),
                   db: Session = Depends(get_db)):
    """批量确认草稿：先全部校验，任一不合法则整体拒绝（不写入任何账单）。"""
    from .categories import _get_owned  # 复用分类归属校验

    errors: list[dict] = []
    for i, item in enumerate(body.items):
        if item.amount_cents <= 0:
            errors.append({"index": i, "reason": "金额必须大于 0"})
            continue
        if item.category_id is not None:
            from ...models import Category
            cat = db.get(Category, item.category_id)
            if cat is None or cat.deleted_at is not None or \
                    (cat.user_id is not None and cat.user_id != user.id):
                errors.append({"index": i, "reason": f"第 {i + 1} 条草稿的分类不存在"})
            elif cat.kind != item.bill_type:
                errors.append({"index": i, "reason": f"分类「{cat.name}」与收支类型不匹配"})
        else:
            # 按名称匹配现有分类
            from ...models import Category
            cat = db.execute(
                __import__("sqlalchemy").select(Category).where(
                    (Category.user_id == user.id) | (Category.user_id.is_(None)),
                    Category.name == item.category_name, Category.kind == item.bill_type,
                    Category.deleted_at.is_(None),
                )
            ).scalar_one_or_none()
            if cat is not None:
                item.category_id = cat.id
            else:
                errors.append({"index": i, "reason":
                               f"分类「{item.category_name}」不存在，请在草稿中选择已有分类"})
    if errors:
        raise biz_error("DRAFT_VALIDATION_FAILED",
                        "部分草稿字段不合法，已拒绝全部保存（不会写入任何账单）",
                        422, fields={"items": errors})

    from ...models import Account
    default_account = db.execute(
        select(Account).where(Account.user_id == user.id, Account.is_default.is_(True))
    ).scalars().first()
    created_ids = []
    for item in body.items:
        account_id = item.account_id
        if account_id is not None:
            acc = db.get(Account, account_id)
            if acc is None or acc.user_id != user.id:
                raise biz_error("ACCOUNT_NOT_FOUND", "账户不存在")
        elif default_account is not None:
            account_id = default_account.id
        bill = Bill(
            user_id=user.id, bill_type=item.bill_type, amount_cents=item.amount_cents,
            category_id=item.category_id, category_name=item.category_name,
            account_id=account_id,
            occurred_at=timeutil.as_app_tz(item.occurred_at) if item.occurred_at else timeutil.now(),
            note=item.note, source=body.source,
        )
        db.add(bill)
        db.flush()
        budgets.sync_budget_for_month(db, user.id, timeutil.local_date(bill.occurred_at))
        anomalies.evaluate_bill(db, bill)
        if account_id is not None:
            from ...models import Goal
            from ...services.srs4_assets.account_service import account_balances
            bal = account_balances(db, user.id)
            for g in db.execute(select(Goal).where(Goal.account_id == account_id)).scalars().all():
                g.current_cents = max(0, bal.get(account_id, 0))
        created_ids.append(bill.id)
    db.commit()
    return DraftConfirmOut(created=created_ids)


def _session_title(question: str) -> str:
    """用提问首句做会话标题，过长截断。"""
    q = " ".join(question.split())
    return q[:22] + ("…" if len(q) > 22 else "")


def _owned_session(db: Session, user: User, session_id: int) -> AiChatSession:
    s = db.get(AiChatSession, session_id)
    if s is None or s.user_id != user.id:
        raise not_found("对话不存在或已删除")
    return s


def _session_out(db: Session, s: AiChatSession) -> ChatSessionOut:
    count = db.execute(
        select(func.count(AiChatMessage.id)).where(AiChatMessage.session_id == s.id)
    ).scalar_one()
    return ChatSessionOut(id=s.id, title=s.title, message_count=count,
                          created_at=s.created_at, updated_at=s.updated_at)


@router.get("/advice/sessions", response_model=list[ChatSessionOut])
def list_advice_sessions(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """当前账号的全部对话，按最近更新倒序。换设备登录看到的是同一份。"""
    rows = db.execute(
        select(AiChatSession, func.count(AiChatMessage.id))
        .outerjoin(AiChatMessage, AiChatMessage.session_id == AiChatSession.id)
        .where(AiChatSession.user_id == user.id)
        .group_by(AiChatSession.id)
        .order_by(AiChatSession.updated_at.desc())
        .limit(200)
    ).all()
    return [ChatSessionOut(id=s.id, title=s.title, message_count=c,
                           created_at=s.created_at, updated_at=s.updated_at)
            for s, c in rows]


@router.post("/advice/sessions", response_model=ChatSessionOut, status_code=201)
def create_advice_session(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """先建一个空会话，用户提问后自动补标题。"""
    s = AiChatSession(user_id=user.id, title="新对话")
    db.add(s)
    db.commit()
    db.refresh(s)
    return _session_out(db, s)


@router.post("/advice/sessions/import", response_model=ChatSessionOut, status_code=201)
def import_advice_session(body: ChatSessionImportIn, user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    """导入浏览器本地存量记录（一次性迁移，不重新调用 AI）。"""
    title = (body.title or "").strip() or next(
        (m.text for m in body.messages if m.role == "user"), "历史对话")
    s = AiChatSession(user_id=user.id, title=title[:120])
    db.add(s)
    db.flush()
    for m in body.messages:
        db.add(AiChatMessage(
            session_id=s.id, user_id=user.id, role=m.role, text=m.text[:8000],
            basis=[b.model_dump() for b in m.basis] if m.basis else None,
            warnings=m.warnings, disclaimer=m.disclaimer, mode=m.mode,
        ))
    db.commit()
    db.refresh(s)
    return _session_out(db, s)


@router.get("/advice/sessions/{session_id}", response_model=ChatSessionDetailOut)
def get_advice_session(session_id: int, user: User = Depends(get_current_user),
                       db: Session = Depends(get_db)):
    s = _owned_session(db, user, session_id)
    msgs = db.execute(
        select(AiChatMessage).where(AiChatMessage.session_id == s.id)
        .order_by(AiChatMessage.id.asc())
    ).scalars().all()
    base = _session_out(db, s)
    return ChatSessionDetailOut(
        **base.model_dump(),
        messages=[ChatMessageOut(
            id=m.id, role=m.role, text=m.text,
            basis=m.basis, warnings=m.warnings,
            disclaimer=m.disclaimer, mode=m.mode, created_at=m.created_at,
        ) for m in msgs],
    )


@router.delete("/advice/sessions/{session_id}", status_code=204)
def delete_advice_session(session_id: int, user: User = Depends(get_current_user),
                          db: Session = Depends(get_db)):
    s = _owned_session(db, user, session_id)
    db.execute(delete(AiChatMessage).where(AiChatMessage.session_id == s.id))
    db.delete(s)
    db.commit()


@router.post("/advice", response_model=AdviceOut)
def advice(body: AdviceIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """提问并落库：同一会话续聊，问答都存服务端，多设备一致。"""
    session = _owned_session(db, user, body.session_id) if body.session_id is not None else None

    result = ai_advice.advise(db, user.id, body.question)

    if session is None:
        session = AiChatSession(user_id=user.id, title=_session_title(body.question))
        db.add(session)
        db.flush()
    elif session.title in ("新对话", ""):
        session.title = _session_title(body.question)

    session.updated_at = timeutil.now()
    db.add(AiChatMessage(session_id=session.id, user_id=user.id, role="user",
                         text=body.question))
    db.add(AiChatMessage(session_id=session.id, user_id=user.id, role="bot",
                         text=result["answer"], basis=result["basis"],
                         warnings=result["warnings"], disclaimer=result["disclaimer"],
                         mode=result["mode"]))
    db.commit()
    db.refresh(session)
    return AdviceOut(**result, session_id=session.id, session_title=session.title,
                     question=body.question)
