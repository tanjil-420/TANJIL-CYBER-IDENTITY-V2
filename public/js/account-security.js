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

  // Signed-in account security / authenticator controls.
  (async () => {
    try {
      const meResponse = await fetch('/api/auth/me', { credentials:'same-origin' });
      if (!meResponse.ok) return;
      $('twoFactorPanel').hidden = false;
      $('securityActivityPanel').hidden = false;
      const activityResponse = await fetch('/api/auth/security-events', { credentials:'same-origin' });
      if (activityResponse.ok) { const activityData = await activityResponse.json(); $('securityActivityList').innerHTML = (activityData.events || []).map(item => `<li><strong>${String(item.event_type || 'security event').replace(/[&<>"']/g, '')}</strong><small>${new Date(item.created_at).toLocaleString()}</small></li>`).join('') || '<li>No activity recorded yet.</li>'; }
      const statusResponse = await fetch('/api/auth/2fa/status', { credentials:'same-origin' });
      const info = await statusResponse.json();
      const paint = () => {
        $('twoFactorStatus').textContent = info.enabled ? `Enabled · ${info.remainingRecoveryCodes} recovery codes remaining` : 'Not enabled. Add an authenticator app for stronger protection.';
        $('startTwoFactor').hidden = info.enabled;
        $('twoFactorCurrentPassword').hidden = info.enabled;
        $('disableTwoFactor').hidden = !info.enabled;
      };
      paint();
      $('startTwoFactor').addEventListener('click', async () => {
        $('startTwoFactor').disabled = true;
        try {
          const password = $('twoFactorCurrentPassword').value;
          if (!password) return status('Enter your current password first.', true);
          const setup = await api('/api/auth/2fa/setup', { password });
          $('twoFactorCurrentPassword').value = '';
          $('twoFactorQr').src = setup.qrDataUrl;
          $('twoFactorSecret').textContent = setup.secret;
          $('twoFactorSetup').hidden = false;
          status('Scan the QR code, then enter the current 6-digit code to enable protection.');
        } catch (error) { status(error.message,true); }
        finally { $('startTwoFactor').disabled = false; }
      });
      $('enableTwoFactor').addEventListener('submit', async event => {
        event.preventDefault();
        try {
          const result = await api('/api/auth/2fa/enable', { code:$('enableTwoFactorCode').value });
          $('recoveryCodes').textContent = result.recoveryCodes.join('\n');
          $('recoveryCodesPanel').hidden = false; $('twoFactorSetup').hidden = true;
          info.enabled = true; info.remainingRecoveryCodes = result.recoveryCodes.length; paint();
          status(result.message || 'Two-step verification enabled.');
        } catch (error) { status(error.message,true); }
      });
      $('copyRecoveryCodes').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText($('recoveryCodes').textContent); status('Recovery codes copied. Store them securely.'); }
        catch { status('Clipboard unavailable. Select and copy the codes manually.',true); }
      });
      $('disableTwoFactor').addEventListener('submit', async event => {
        event.preventDefault();
        try {
          const result = await api('/api/auth/2fa/disable', { password:$('disableTwoFactorPassword').value, code:$('disableTwoFactorCode').value });
          info.enabled = false; info.remainingRecoveryCodes = 0; paint(); $('disableTwoFactor').reset(); $('recoveryCodesPanel').hidden = true;
          status(result.message || 'Two-step verification disabled.');
        } catch (error) { status(error.message,true); }
      });
    } catch { /* account security tools remain hidden when signed out */ }
  })();
})();
