// Turn an error thrown by apiRequest into text for the user.
//   errorText(e, t, 'signup.errGeneric')
// Uses the translated friendly message for network/server failures
// (err.i18nKey), else the server's own message (validation, conflicts…),
// else the screen's fallback key.
export function errorText(err, t, fallbackKey) {
  if (err?.i18nKey) return t(err.i18nKey);
  return err?.message || t(fallbackKey);
}
