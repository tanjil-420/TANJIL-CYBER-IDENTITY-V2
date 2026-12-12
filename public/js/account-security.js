'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const verifyToken = params.get('verify');
  const resetToken = params.get('reset');
  function status(message, isError = false) {
    $('securityStatus').textContent = message;
    $('securityStatus').classList.toggle('error', isError);
  }
  async function api(path, body) {
    const response = await fetch(path, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
    return data;
  }
  if (verifyToken) {
    $('verifyPanel').hidden = false; $('resendPanel').hidden = true; $('requestPanel').hidden = true;
    $('verifyButton').addEventListener('click', async () => {
      $('verifyButton').disabled = true;
      try { const data = await api('/api/auth/verify-email', { token: verifyToken }); status(data.message || 'Email verified. You can now sign in.'); }
      catch (error) { status(error.message, true); }
      finally { $('verifyButton').disabled = false; }
    }, { once: true });
  }
  if (resetToken) {
    $('completePanel').hidden = false; $('resendPanel').hidden = true; $('requestPanel').hidden = true;
    $('completeForm').addEventListener('submit', async event => {
      event.preventDefault();
      const password = $('newPassword').value;
      if (password !== $('confirmPassword').value) return status('Passwords do not match.', true);
      const button = $('completeForm').querySelector('button'); button.disabled = true;
      try { const data = await api('/api/auth/password-reset/complete', { token: resetToken, password }); status(data.message || 'Password updated.'); $('completeForm').reset(); }
      catch (error) { status(error.message, true); }
      finally { button.disabled = false; }
    });
  }
  $('resendForm').addEventListener('submit', async event => {
    event.preventDefault(); const button = $('resendForm').querySelector('button'); button.disabled = true;
    try { const data = await api('/api/auth/resend-verification', { email: $('resendEmail').value }); status(data.message || 'Check your inbox.'); }
    catch (error) { status(error.message, true); }
    finally { button.disabled = false; }
  });
  $('requestForm').addEventListener('submit', async event => {
    event.preventDefault(); const button = $('requestForm').querySelector('button'); button.disabled = true;
    try { const data = await api('/api/auth/password-reset/request', { email: $('resetEmail').value }); status(data.message || 'Check your inbox.'); }
    catch (error) { status(error.message, true); }
    finally { button.disabled = false; }
  });
})();
