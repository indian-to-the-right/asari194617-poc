from base64 import b64encode
from hashlib import sha256
from html import escape
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import HTMLResponse, JSONResponse

from .config import Settings, get_settings

router = APIRouter(include_in_schema=False)
BUNDLE_ID = "com.asari194617.geekpoc"
VERIFICATION_PATH = "/auth/verify"

_STYLE = """
:root { color-scheme: light dark; font-family: system-ui, sans-serif; }
body { margin: 0; min-height: 100svh; display: grid; place-items: center;
  background: #f2f5fa; color: #14223c; }
main { box-sizing: border-box; width: min(100%, 34rem); padding: 2rem; }
h1 { margin: 0 0 .75rem; font-size: 1.75rem; line-height: 1.4; }
h2 { margin: 1.5rem 0 .5rem; font-size: 1.25rem; line-height: 1.5; }
p { margin: 0 0 1.5rem; line-height: 1.7; }
a { display: inline-block; box-sizing: border-box; padding: .85rem 1.25rem;
  border-radius: .75rem; background: #194db6; color: #fff; font-weight: 700; }
a:focus-visible { outline: 3px solid #194db6; outline-offset: 4px; }
a[hidden] { display: none; }
#open-web { margin: .5rem 0 0; background: transparent; color: #194db6; }
@media (prefers-color-scheme: dark) {
  body { background: #111a2b; color: #eef3ff; }
  a { background: #99bdff; color: #122443; }
  a:focus-visible { outline-color: #99bdff; }
  #open-web { color: #99bdff; }
}
"""

_SCRIPT = """
const match = /^#token=([A-Za-z0-9_-]{43})$/.exec(window.location.hash);
if (match) {
  const clearFragment = () => window.history.replaceState(null, '', '/auth/verify');
  const link = document.getElementById('open-app');
  const instructions = document.getElementById('instructions');
  link.href = `yorimichi-ride://auth/verify?token=${match[1]}`;
  link.hidden = false;
  instructions.textContent = 'アプリを開いてログインを続けてください。';
  link.addEventListener('click', clearFragment);

  const webLink = document.getElementById('open-web');
  if (webLink) {
    webLink.hidden = false;
    instructions.textContent = 'アプリかブラウザーを選んでログインを続けてください。';
    webLink.addEventListener('click', () => {
      webLink.hash = `token=${match[1]}`;
      clearFragment();
    });
  }
}
"""


def _email_landing_html(web_origin: str | None) -> str:
    web_link = ""
    if web_origin is not None:
        url = escape(f"{web_origin}{VERIFICATION_PATH}", quote=True)
        web_link = f'<a id="open-web" rel="noreferrer" href="{url}" hidden>ブラウザーで続ける</a>'

    return f"""<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>よりみちライドにログインする</title>
    <style>{_STYLE}</style>
  </head>
  <body>
    <main>
      <h1>よりみちライドにログインする</h1>
      <p id="instructions">受信したメールからログイン用のリンクを開いてください。</p>
      <a id="open-app" rel="noreferrer" hidden>よりみちライドを開く</a>
      {web_link}
      <noscript><p>ブラウザーでJavaScriptを有効にしてから、もう一度リンクを開いてください。</p></noscript>
    </main>
    <script>{_SCRIPT}</script>
  </body>
</html>
"""


def _csp_hash(content: str) -> str:
    return b64encode(sha256(content.encode()).digest()).decode("ascii")


_COMMON_HEADERS = {"X-Content-Type-Options": "nosniff"}
_LANDING_HEADERS = {
    **_COMMON_HEADERS,
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": (
        "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; "
        f"script-src 'sha256-{_csp_hash(_SCRIPT)}'; style-src 'sha256-{_csp_hash(_STYLE)}'"
    ),
}


@router.get("/.well-known/apple-app-site-association")
@router.get("/apple-app-site-association")
def apple_app_site_association(
    settings: Annotated[Settings, Depends(get_settings)],
) -> JSONResponse:
    if settings.apple_team_id is None:
        raise HTTPException(status_code=404, detail="Apple associated domains are not configured")

    app_id = f"{settings.apple_team_id}.{BUNDLE_ID}"
    return JSONResponse(
        {
            "applinks": {
                "details": [{"appIDs": [app_id], "components": [{"/": VERIFICATION_PATH}]}]
            },
            "webcredentials": {"apps": [app_id]},
        },
        headers={**_COMMON_HEADERS, "Cache-Control": "public, max-age=300"},
    )


@router.get(VERIFICATION_PATH, response_class=HTMLResponse)
def email_link_landing(settings: Annotated[Settings, Depends(get_settings)]) -> HTMLResponse:
    return HTMLResponse(
        _email_landing_html(settings.email_web_app_origin), headers=_LANDING_HEADERS
    )


@router.get("/auth/migration", response_class=HTMLResponse)
def account_migration_guide(settings: Annotated[Settings, Depends(get_settings)]) -> HTMLResponse:
    return HTMLResponse(
        f"""<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>よりみちライドのアカウント移行と復旧</title>
    <style>{_STYLE}</style>
  </head>
  <body>
    <main>
      <h1>よりみちライドのアカウント移行と復旧</h1>
      <p>ログイン方法がパスワードからメールのリンクに変わりました。
      旧版で「指定した情報が見つかりません」「入力内容を確認してください」と出たら、
      アプリを削除せず、TestFlightで「よりみちライド」を開いて最新版に更新してください。</p>
      <h2>ログイン中の方</h2>
      <p>メールをまだ登録していない方は、<strong>今のログインの有効期限が切れる前に</strong>
      連携してください。ログアウトせず、同じiPhoneで「管理する」の「メールアドレスを登録する」
      からリンクを送り、{settings.magic_link_ttl_minutes}分以内にそのiPhoneで開きます。
      登録欄が消えたら連携完了です。</p>
      <h2>メールを登録済みの方・初めての方</h2>
      <p>「管理する」でメールアドレスを入力し、届いたリンクからログインします。
      初めての方はリンクを開いた後にユーザーIDと表示名を登録します。</p>
      <h2>メール未登録でログインできない方</h2>
      <p>新しいアカウントを作っても、以前の投稿や保存は引き継がれません。
      TestFlightで「よりみちライド」を開き、フィードバックから「アカウント復旧希望」と
      お知らせください。送信できない場合は招待を受けた際の担当者に個別にご連絡ください。</p>
      <p>運営が本人確認の手順をご案内します。パスワード、招待コード、メールのリンク、
      画面の写真は送らないでください。</p>
    </main>
  </body>
</html>""",
        headers=_LANDING_HEADERS,
    )
