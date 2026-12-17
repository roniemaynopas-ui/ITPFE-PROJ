import View from "./View.js";

export default class SignupView extends View {
  template() {
    return `
      <section class="auth-page">
        <div class="auth-image auth-image-signup" role="img" aria-label="A welcoming escape in nature"></div>
        <div class="auth-panel"><div class="auth-box">
          <span class="eyebrow">YOUR NEXT CHAPTER</span><h1>Make yourself at home.</h1><p class="auth-intro">Create an account and start saving the stays you love.</p>
          <form data-form="signup" class="form-stack">
            <label>Full name<input name="name" autocomplete="name" required minlength="2" placeholder="Your name"></label>
            <label>Email address<input name="email" type="email" autocomplete="email" required placeholder="you@example.com"></label>
            <div class="password-form-field"><label for="signup-password">Password</label><span class="password-field"><input id="signup-password" name="password" type="password" autocomplete="new-password" required minlength="6" placeholder="At least 6 characters"><button type="button" class="password-toggle" aria-label="Show password" aria-controls="signup-password" aria-pressed="false" data-action="toggle-password"><svg class="icon-eye" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg><svg class="icon-eye-off" viewBox="0 0 24 24" aria-hidden="true"><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8"/><path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.1 3.9M6.2 6.2C3.5 8 2 12 2 12s3.6 7 10 7a10.7 10.7 0 0 0 3.1-.5"/></svg></button></span></div>
            <button class="button button-primary button-full" type="submit">Create account <span>→</span></button>
            <p class="form-message" aria-live="polite"></p>
          </form>
          <p class="auth-switch">Already have an account? <a href="#/login">Sign in</a></p>
          <p class="auth-disclaimer">Demo project: your account is saved only in this browser.</p>
        </div></div>
      </section>`;
  }
}
