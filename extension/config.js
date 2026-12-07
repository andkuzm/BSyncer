// OAuth client of type "Web application" from Google Cloud Console.
// Its "Authorized redirect URIs" must contain exactly the value of
// chrome.identity.getRedirectURL() (shown in the popup), e.g.
//   https://<extension-id>.chromiumapp.org/
export const CLIENT_ID = '1072375557983-nn066stuo9db3ihh0f33kg7fmf90eetr.apps.googleusercontent.com';

// drive.appdata = hidden per-app folder; non-sensitive scope (no restricted-scope audit).
export const SCOPES = ['https://www.googleapis.com/auth/drive.appdata'];
