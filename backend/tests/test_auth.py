"""注册 / 登录 / 锁定 / 会话。"""
from .conftest import auth_header, register


def test_register_and_login(client):
    data = register(client)
    assert data["user"]["username"] == "alice"
    assert data["token_type"] == "bearer"
    # 登录成功
    r = client.post("/api/auth/login", json={"username": "alice", "password": "Passw0rd123"})
    assert r.status_code == 200
    me = client.get("/api/auth/me", headers=auth_header(r.json()["access_token"]))
    assert me.status_code == 200 and me.json()["username"] == "alice"


def test_register_requires_email_code(client):
    # 未验证邮箱不能直接注册
    r = client.post("/api/auth/register", json={
        "username": "verifyme", "password": "Passw0rd123",
        "email": "verify@example.com", "code": "000000"})
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "INVALID_CODE"
    # 发码后带正确验证码注册成功
    r = client.post("/api/auth/email-code/request", json={
        "email": "verify@example.com", "purpose": "register"})
    assert r.status_code == 202
    r = client.post("/api/auth/register", json={
        "username": "verifyme", "password": "Passw0rd123",
        "email": "verify@example.com", "code": r.json()["dev_code"]})
    assert r.status_code == 201


def test_duplicate_username(client):
    register(client)
    r = client.post("/api/auth/register", json={
        "username": "alice", "password": "Passw0rd999", "email": "other@example.com", "code": "000000"})
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "USERNAME_TAKEN"


def test_duplicate_email(client):
    register(client, username="alice", email="same@example.com")
    r = client.post("/api/auth/register", json={
        "username": "bob2026", "password": "Passw0rd999", "email": "same@example.com", "code": "000000"})
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "EMAIL_TAKEN"


def test_email_required(client):
    # 缺省或空邮箱均应在 schema 校验阶段被拒绝（SRS 3.3.1.1 注册输入项）
    r = client.post("/api/auth/register", json={
        "username": "dave", "password": "Passw0rd123"})
    assert r.status_code == 422
    r = client.post("/api/auth/register", json={
        "username": "dave", "password": "Passw0rd123", "email": ""})
    assert r.status_code == 422


def test_weak_password_rejected(client):
    r = client.post("/api/auth/register", json={
        "username": "carol", "password": "short1", "email": "carol@example.com", "code": "000000"})
    assert r.status_code == 422
    r = client.post("/api/auth/register", json={
        "username": "carol", "password": "onlyletters", "email": "carol@example.com", "code": "000000"})
    assert r.status_code == 422


def test_login_wrong_password(client):
    register(client)
    r = client.post("/api/auth/login", json={"username": "alice", "password": "wrongpass1"})
    assert r.status_code == 401
    assert r.json()["detail"]["code"] == "BAD_CREDENTIALS"


def test_login_lockout_after_3_failures(client):
    register(client)
    for _ in range(3):
        client.post("/api/auth/login", json={"username": "alice", "password": "wrongpass1"})
    # 第 4 次即使密码正确也被锁定
    r = client.post("/api/auth/login", json={"username": "alice", "password": "Passw0rd123"})
    assert r.status_code == 403
    assert r.json()["detail"]["code"] == "ACCOUNT_LOCKED"


def test_unauthorized_no_token(client):
    assert client.get("/api/profile").status_code == 401
    assert client.get("/api/bills").status_code == 401


def test_invalid_token(client):
    r = client.get("/api/bills", headers=auth_header("not-a-token"))
    assert r.status_code == 401


def test_login_with_email(client):
    register(client)
    # 用注册邮箱同样可以登录；大写输入也应匹配（邮箱统一小写存储）
    r = client.post("/api/auth/login",
                    json={"username": "ALICE@example.com", "password": "Passw0rd123"})
    assert r.status_code == 200
    assert r.json()["user"]["username"] == "alice"


def test_password_reset_demo_flow(client):
    # SMTP 未配置：request 进入演示模式，直接回传验证码，不冒充发信
    register(client)
    r = client.post("/api/auth/password-reset/request",
                    json={"email": "alice@example.com"})
    assert r.status_code == 202
    body = r.json()
    assert body["dev_mode"] is True
    code = body["dev_code"]
    assert len(code) == 6 and "邮件服务未配置" in body["message"]
    # 用演示验证码完成重置，新密码可登录
    r = client.post("/api/auth/password-reset/confirm", json={
        "email": "alice@example.com", "code": code,
        "new_password": "NewPass456"})
    assert r.status_code == 200
    r = client.post("/api/auth/login",
                    json={"username": "alice", "password": "NewPass456"})
    assert r.status_code == 200


def test_password_reset_unknown_email(client):
    r = client.post("/api/auth/password-reset/request",
                    json={"email": "nobody@example.com"})
    assert r.status_code == 404
    assert r.json()["detail"]["code"] == "EMAIL_NOT_FOUND"


def test_chinese_and_long_username(client):
    register(client, username="张三同学", email="zhangsan@example.com")
    r = client.post("/api/auth/login", json={"username": "张三同学", "password": "Passw0rd123"})
    assert r.status_code == 200
    long_name = "超长用户名" * 20
    data = register(client, username=long_name, email="longname@example.com")
    assert data["user"]["username"] == long_name


def test_email_code_login_demo_flow(client):
    register(client)
    r = client.post("/api/auth/email-code/request",
                    json={"email": "alice@example.com", "purpose": "login"})
    assert r.status_code == 202
    body = r.json()
    assert body["dev_mode"] is True
    r = client.post("/api/auth/email-code/login",
                    json={"email": "alice@example.com", "code": body["dev_code"]})
    assert r.status_code == 200
    assert r.json()["user"]["username"] == "alice"


def test_email_code_login_unknown_email(client):
    r = client.post("/api/auth/email-code/request",
                    json={"email": "nobody@example.com", "purpose": "login"})
    assert r.status_code == 404
    assert r.json()["detail"]["code"] == "EMAIL_NOT_FOUND"


def test_avatar_update_and_remove(client):
    data = register(client)
    h = auth_header(data["access_token"])
    avatar = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD/2w=="
    r = client.put("/api/profile/avatar", json={"avatar_url": avatar}, headers=h)
    assert r.status_code == 200
    assert r.json()["avatar_url"] == avatar
    assert client.get("/api/auth/me", headers=h).json()["avatar_url"] == avatar
    # 非法格式不得写入
    r = client.put("/api/profile/avatar", json={"avatar_url": "https://example.com/a.png"}, headers=h)
    assert r.status_code == 422
    # 传 null 表示移除
    r = client.put("/api/profile/avatar", json={"avatar_url": None}, headers=h)
    assert r.status_code == 200
    assert r.json()["avatar_url"] is None


def test_change_email_requires_verification(client):
    data = register(client)
    h = auth_header(data["access_token"])
    # 没有验证码不得更换
    r = client.put("/api/profile/email",
                   json={"email": "new@example.com", "code": "000000"}, headers=h)
    assert r.status_code == 400
    assert r.json()["detail"]["code"] == "INVALID_CODE"
    # 向新邮箱发码后验证通过才更新
    r = client.post("/api/auth/email-code/request",
                    json={"email": "new@example.com", "purpose": "bind"})
    assert r.status_code == 202
    code = r.json()["dev_code"]
    r = client.put("/api/profile/email",
                   json={"email": "new@example.com", "code": code}, headers=h)
    assert r.status_code == 200
    assert client.get("/api/auth/me", headers=h).json()["email"] == "new@example.com"
