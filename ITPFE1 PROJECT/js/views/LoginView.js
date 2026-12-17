import View from "./View.js";

export default class LoginView extends View {
  template() {
    return `
      <section class="auth-page">
        <div class="auth-image" role="img" aria-label="A quiet home away from home"></div>
        <div class="auth-panel"><div class="auth-box">
          <span class="eyebrow">WELCOME BACK</span><h1>Good to see you.</h1><p class="auth-intro">Sign in to pick up right where your next getaway begins.</p>
          <form data-form="login" class="form-stack">
            <label>Email address<input name="email" type="email" autocomplete="email" required placeholder="you@example.com"></label>
            <div class="password-form-field"><label for="login-password">Password</label><span class="password-field"><input id="login-password" name="password" type="password" autocomplete="current-password" required minlength="6" placeholder="Enter your password"><button type="button" class="password-toggle" aria-label="Show password" aria-controls="login-password" aria-pressed="false" data-action="toggle-password"><svg class="icon-eye" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg><svg class="icon-eye-off" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.1 3.9M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7a10.7 10.7 0 0 0 3.1-.5"/></svg></button></span></div>
            <button class="button button-primary button-full" type="submit">Sign in <span>→</span></button>
            <p class="form-message" aria-live="polite"></p>
          </form>
          <aside class="demo-admin-access"><strong>Admin demo account</strong><span>admin@lodgefinder.com</span><span>Password: Admin123!</span></aside>
          <p class="auth-switch">New to LodgeFinder? <a href="#/signup">Create an account</a></p>
          <p class="auth-disclaimer">Demo only: account roles are stored in this browser, not protected by a server.</p>
        </div></div>
      </section>`;
  }
}
