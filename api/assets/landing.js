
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
