const sessionKey = 'relay-admin-token';
// 登录页沿用同一套主题解析（admin-theme.js 已在 head 中同步执行）。
const loginShell = document.querySelector('#login-shell');
const form = document.querySelector('#admin-login-form');
const tokenInput = document.querySelector('#token');
const submitButton = document.querySelector('#connect');
const message = document.querySelector('#login-message');

let validating = false;

async function verifyToken(token) {
  const response = await fetch('/admin/api/summary', {
    headers: { authorization: `Bearer ${token}` },
  });
  if (response.status === 401) {
    const error = new Error('admin_unauthorized');
    error.code = 'admin_unauthorized';
    throw error;
  }
  if (!response.ok) {
    throw new Error('relay_unavailable');
  }
}

async function submitToken(token, { existingSession = false } = {}) {
  if (validating) return;
  validating = true;
  tokenInput.disabled = true;
  submitButton.disabled = true;
  message.textContent = existingSession ? '' : '正在登录…';
  try {
    await verifyToken(token);
    sessionStorage.setItem(sessionKey, token);
    window.location.replace('/admin');
  } catch (error) {
    if (error?.code === 'admin_unauthorized') {
      sessionStorage.removeItem(sessionKey);
      message.textContent = existingSession ? '' : '管理 Token 不正确';
    } else {
      message.textContent = '暂时无法连接 Relay，请稍后重试';
    }
    loginShell.hidden = false;
    tokenInput.disabled = false;
    submitButton.disabled = false;
    tokenInput.focus();
  } finally {
    validating = false;
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  const token = tokenInput.value.trim();
  if (!token) {
    message.textContent = '请输入管理 Token';
    tokenInput.focus();
    return;
  }
  submitToken(token);
});

const existingToken = sessionStorage.getItem(sessionKey)?.trim() || '';
if (existingToken) {
  submitToken(existingToken, { existingSession: true });
} else {
  loginShell.hidden = false;
  tokenInput.focus();
}
