# Known limitations

## P0 · Verification and Security

- **Google in the browser.** In a live test, a redirect was received to verify the user. End-to-end reading of the issue and reconciliation of today's date on the real page remain unverified. There is no automatic CAPTCHA bypass. The fast route uses the request URL. Manual entry into the site field is not verified by this test.
- **System clock.** Computer time is used. If the OS clock or zone is incorrect, the local response may also be incorrect.
- **Stop.** Cancel affects the following steps and interrupted operations. A Windows action that has already completed or an external operation that has started is not rolled back automatically.
- **Memory.** During parallel packaging with 2.6 GB of free RAM, the design agent rejected the launch. A separate run was completed. Resource check saved.
- **Windows build.** Local x64 build without digital signature, ASAR disabled. Installation, update over an existing profile and removal on a clean machine have not been tested.

## P1 · Quality and coverage

- Recognition of short questions is based on rules. Text matching supports a limited set of date formats. Sources may not be dated, and times modified do not ensure that the content is current. Number, relevance, and reference checks do not prove that all statements are semantically correct.
- For Tavily, the contract with a test HTTP response has been verified. A real paid key was not used. The composition and availability of search results are changing.
- Tested Windows monitoring and stopping during planning. Managing other people's applications, entering sensitive data, and irreversible actions were not part of the live tests. The editing script was tested on a temporary project with a scenario model.
- Local model capabilities depend on Ollama version and template. Automatic model replacement in the middle of a task is not implemented. Diagnostics are available for incompatible models.
- The project agent and desktop have different logs and recovery mechanisms. There is no single guarantee for resuming an arbitrary step after a failure.

## P2 · Further development

We need to measure the time to the first response, the load of screenshots and the size of client modules. When building, Vite warns about a large editor module. Expansion of Deep Research, project memory, Skills, MCP, Performance Lab and rollback will be carried out in the next iterations.
