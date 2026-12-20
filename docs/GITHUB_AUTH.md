# Login via GitHub

Kovrelon uses **OAuth device flow**: you enter the shortcode on github.com, the password and tokens are not entered into Kovrelon.

## Why you need your own Client ID

An open source application cannot securely store an OAuth secret (client secret), so Kovrelon does not contain one. Device flow works without a secret, but GitHub requires the Client ID of the registered OAuth App. Kovrelon does not invent or embed someone else's Client ID.

## Setup (one time, 2 minutes)

1. github.com → Settings → Developer settings → OAuth Apps → **New OAuth App**.
2. Name - any (for example, “Kovrelon Studio”), Homepage URL - `http://127.0.0.1:3210`, Callback URL - `http://127.0.0.1:3210` (not used for device flow).
3. Create an application, check **Enable Device Flow** on its page and save.
4. Copy **Client ID** (not a secret!) to Kovrelon: GitHub page → “Login via GitHub” → Client ID field → “Save”. Or set the variable `NEXUS_GITHUB_CLIENT_ID`.
5. In the same place “Get login code” → “Open github.com/login/device” → enter the code and confirm. Kovrelon itself will see that the login is completed.

## What rights are being requested

- `read:user` - name, login and avatar.
- `public_repo` - public repositories: list, cloning, push and pull request.
- `repo` - only if you have enabled working with private repositories.

Push and creation of pull requests are carried out **only after your confirmation** in Kovrelon.

## Where is the token stored?

- Windows: your account's DPAPI is encrypted; otherwise AES-GCM with the key in the data folder.
- The token does not go into: the interface, the model, chat history, logs or exported archives. git receives it through process environment variables (header `http.extraheader`) only for the duration of one command; it is not written to `.git/config` and to the remote address.
- “Exit” removes the token from the storage; You can completely revoke access at github.com → Settings → Applications.

## If it doesn't work

- “Device flow disabled” - enable Enable Device Flow in the OAuth App settings.
- “Code has expired” - start logging in again, the code lasts about 15 minutes.
- The manual token (fine-grained PAT) remains a fallback option for the “Other methods (access token)” link, but is not the main login method.
- Multiple accounts: after logging in, click on your login → “Add account”, switch to “Make active”.
