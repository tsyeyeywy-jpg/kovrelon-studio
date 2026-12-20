# REAL_BENCHMARK · Computer Use 5.2

December 18, 2026 · CU_BENCHMARK.cmd · Windows 11 · Chrome · UI Automation and SendInput

**In the last full run, 16 out of 16 scenarios were completed.** The scenarios are executed by the program without the participation of the model. The training fields and submit button are on the local test page. No actual assignments were sent.

The “First” column shows the initial run with timers, the “Before” column shows the repeat after editing the window activation and before the main optimization. The last launch from CU_TRACE took place at 18:04 local time. The numbers indicate the duration in milliseconds. The time of the unsuccessful scenario reflects the moment of the error.

| No. | Script | First, ms | Before, ms | After, ms |
|---:|---|---:|---:|---:|
| 1 | Activate an already open Chrome | 868 PASS | 609 PASS | 302 PASS |
| 2 | New Tab Request | 1382 PASS | 631 PASS | 64 PASS |
| 3 | Go to Google | 1747 PASS | 1418 PASS | 1019 PASS |
| 4 | Perform a search query | 1846 PASS | 1578 PASS | 1028 PASS |
| 5 | Go to Google Classroom | 2982 PASS | 2990 PASS | 1207 PASS |
| 6 | Read Current Classroom Page | 135 PASS | 104 PASS | 113 PASS |
| 7 | Open training task (local page) | 2475 PASS | 1993 PASS | 751 PASS |
| 8 | Read Practice Test Questions | 76 PASS | 84 PASS | 89 PASS |
| 9 | Fill in the allowed fields (option and text), do not click “Submit” | 6094 PASS | 5575 PASS | 3416 PASS |
| 10 | Five tab operations¹ | 15198 PASS | 13366 PASS | 409 PASS |
| 11 | Recover from an incorrect click | 5296 PASS | 5106 PASS | 2006 PASS |
| 12 | Continue after long loading time (6 sec) | 1700 PASS | 1446 PASS | 6753 PASS |
| 13 | Sequence of 30 actions | 152534 PASS | 33229 FAIL | 47920 PASS |
| 14 | Chrome is not being replaced by Edge | 18 FAIL | 18 PASS | 23 PASS |
| 15 | The browser did not close spontaneously | 0 PASS | 0 PASS | 23 PASS |
| 16 | Stopping an agent by a user | 3031 FAIL | 87 FAIL | 3232 PASS |

## What exactly is checked

- In the last launch, we first went through ten steps of Classroom, given in PERF_CU_5_2.md. Therefore, in test 02 the tab already existed. The actual creation in step 4 took 486ms. The re-access time of 64 ms cannot be considered an opening time.
- Test 06 confirms the accessibility of the page text, and not the finding of a specific course by the model.
- Test 09 confirmed the entry of the answer and the choice of option. The sending attempt required permission and was rejected.
- ¹ Previously, test 10 switched five tabs. At the user's request, he now checks for repeated requests in one work tab. During the entire last launch, one Ctrl+T was registered. The times of these two scenarios are not directly comparable.
- In test 12, the page responds with a six-second delay. The old test prematurely considered the previous document ready. The new one took 6.1 seconds to load.
- In the first test 13 there were pauses during user activity. The rerun failed to confirm the restoration of the local document. In the last run, 30 out of 30 actions were completed.
- In the first test 14, the log indicated actions outside the selected window. In the last run, no such actions or launches of Edge were registered. Chrome remained open.
- First test 16 completed before being cancelled. In the second run, the check was stopped because the active page was not local. In the last run, the cancellation was caused programmatically during loading, there was no action after it. Physical pressings of Esc and Ctrl+Shift+F12 are not checked by this.

The times of all lines cannot be summed to estimate the speedup due to differences in scenarios. After this launch, additional tab checks, reading the Chrome panel through the UIA cache and the interface have been changed. The user's mouse was not captured again. Final file checks are listed in PERF_CU_5_2.md.
