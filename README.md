# Waypoint

**Development handoff · 18 December 2026 · private Windows pilot**

Waypoint is a personal browser workspace with AI chat, static website previews and a three-profile video studio. The immediate goal is one verified campaign workflow on an 8 GB Windows laptop. Run locally without new hosting or billing. Public release, continuous cloud operation and full Chrome feature parity remain future work.

**Continue here** — [Start on Windows](#private-windows-edition) · [Connect accounts](#set-up-local-automation) · [Code map](#architecture-and-recovery) · [Cloud reference](#cloud-edition) · [Model setup](#model-routes) · [AI handoff](AGENTS.md)

## Current state and evidence

| Area | Last evidence | Remaining work |
| --- | --- | --- |
| Local workspace | Launcher, loopback server, one-time sign-in and reopening a fresh tab verified. Local sign-in renews for 90 days in the same browser profile. | Verify after Windows reboot. Start the launcher again after shutdown. No Windows startup task is installed. |
| AI chat | Real Qwen2.5 0.5B Q4 inference via llama.cpp, full-width chat, model selector, conversation history, text attachments and optional browser speech input. | Only Qwen small was confirmed locally. A configured provider or model name does not prove a successful chat. Test each required hosted model again. |
| Browsing | Ordinary local searches and links open in the user's browser. Remote Chromium, an optional WebView2 browser and the local web UI are separate implementations. | Nested sandboxed Chromium timed out on this Windows environment. Cloud search encountered verification loops. Public sites use manual control. General autonomous browsing remains incomplete. |
| Local projects | Static HTML, CSS and JS can be saved to an approved folder. Companion and desktop preview code live here. A counter and a multi-file fixture ran in earlier tests. | Verify native folder selection and VS Code launch on a clean install. No general-purpose shell or unrestricted laptop agent. |
| Clip Studio | Real FFmpeg converted three copies of saved samples to five-second 720 × 1280 MP4s. Six simulated uploads and six test-form submissions passed. | No live publishing or payout has been verified. No general YouTube downloader. A permitted original, matching account and explicit rights record are required. |
| Accounts | Sports, Motivation and Streaming & Gaming each have independent YouTube and Instagram destinations. Last local observation had all three paused with zero queued, no connected destinations and three held examples. | Google desktop client file absent. Meta credentials and Content Rewards verification pending. Do not infer account state from this document. |
| Rewards | Public campaign lookup worked. Dedicated Chrome launch failed in the test environment. The extension form script succeeded against controlled HTML. | Test extension installation, actual form labels, account identity, publication visibility and dashboard confirmation. No supported private submission API is assumed. |
| Mobile and cloud | Optional phone pairing and manual handoff code, Docker, Compose, Azure migration tools and historical Railway work exist. | Phone controls are off on localhost. Cloud availability, trial balance and automatic restart are unknown. No around-the-clock operation on a sleeping laptop. |

## Next session

Give the next assistant the repository and this request.

> Read README.md and AGENTS.md, inspect git status and the current implementation, then run the offline tests. Start with Sports only. Check account readiness without printing secrets. Keep the queue paused and hold drafts for review. Help me connect the accounts, then prepare one authorized clip. Report what was simulated and what actually worked. Ask before making a public post or a live campaign submission.

1. Check the selected checkout and runtime. Do not start another worker against the same database or assume a fresh checkout has the user's data.
2. Verify **Sports** first. Configure the Google desktop client and Meta app. Let the owner complete login, MFA, consent and social verification. Confirm each destination ID and the same accounts in Content Rewards.
3. Test one permitted original with **Hold each new clip for approval** on. Check framing, audio, audience, credits, duration, campaign budget, disclosures and any draft approval. Never use a starter as evidence of eligibility.
4. After the owner approves a live test, enable one destination first. Check the public URL, correct account, real platform receipt and campaign dashboard before enabling the second platform. Stop on ambiguity. Repeat for the other profiles only after the first pass is verified.
5. Keep a dated record of results here. Priorities after account testing are reliable sign-in, upload recovery, cleaner onboarding, model availability and browser performance. Evaluate hosting only when requested.

## How the local system fits together

```text
Windows launcher -> local-windows.mjs -> server.mjs on 127.0.0.1:8747
  public/ web UI -> /api/chat -> models.mjs -> qwen.mjs or a configured HTTPS provider
                 -> /api/studio -> studio.mjs -> SQLite job state and MP4 blobs
  approved Inbox or creator library -> clips.mjs -> held or queued highlight
  scheduler -> permission and destination checks -> social.mjs -> platform receipt
  opted-in receipt -> campaign-browser.mjs or rewards-extension/ -> campaign form
  confirmed form message -> pending review -> manual dashboard and payout reconciliation
```

| Change | Start reading |
| --- | --- |
| Login, previous tabs, home, chat and downloads | [local-windows.mjs](local-windows.mjs), [server.mjs](server.mjs), [app.js](public/app.js), [conversation.js](public/conversation.js) |
| Approval records, matching and scheduled jobs | [inbox.mjs](inbox.mjs), [library.mjs](library.mjs), [studio.mjs](studio.mjs), [studio.js](public/studio.js) |
| OAuth, direct uploads, permission rechecks and receipts | [social.mjs](social.mjs), [studio.mjs](studio.mjs), [local tests](test/local.test.mjs) |
| Campaign states, deadlines, browser helper and manual ledger | [rewards.mjs](rewards.mjs), [campaign-browser.mjs](campaign-browser.mjs), [extension](rewards-extension), [rewards UI](public/rewards.js) |
| Rendering or model changes | [clips.mjs](clips.mjs), [models.mjs](models.mjs), [qwen.mjs](qwen.mjs), [tests](test) |

**Queue behavior.** A held draft must be assigned before posting. Approved automation can queue directly. Sending records each platform receipt separately. Interrupted uploads enter review. A missing submission confirmation pauses that profile. Inspect job notices, destination receipts and the official dashboard before resuming. Do not retry a public action just because the local response was lost. Stop or pause each profile before maintenance. Signing out only clears browser access.

**Profile rules.** Sports covers football, basketball, American football and tennis. Cricket is excluded. Streaming & Gaming covers authorized gaming and streamer footage. Motivation is separate. Choosing a creator, trending video or category confers no rights. Motion scoring selects active moments and may need manual correction.

## Recreate a clean checkout

Use Windows x64, Node.js 24 with npm, Chrome or Edge and PowerShell. The backend uses Node built-ins including SQLite, crypto, HTTP and child processes. The web interface uses native HTML, CSS and JavaScript. Playwright Core is pinned in the npm lockfile. There is no front-end build step.

```powershell
npm ci
npm test
node local-windows.mjs
```

Run from the repository root. The last command initializes **a sibling directory** named `Waypoint-Local` and starts the server. Stop that foreground process with Ctrl+C before using **Start Waypoint.cmd**. Never open public/index.html directly. To use real clipping and local chat install the following artifacts outside Git. These are the fingerprints of the original tested downloads. Verify with `Get-FileHash -Algorithm SHA256` before extracting. The FFmpeg release link rotates. If a digest changes, verify a new release independently before using it.

| Artifact | Placement under Waypoint-Local | SHA-256 |
| --- | --- | --- |
| [Gyan FFmpeg essentials ZIP](https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip) | tools/ffmpeg.exe and tools/ffprobe.exe | `b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd` |
| [llama.cpp b13132 CPU x64](https://github.com/ggml-org/llama.cpp/releases/download/b13132/llama-b13132-bin-win-cpu-x64.zip) | engine/llama-server.exe and matching DLLs | `a6e7c6fc3473e09dd2af53cb6a1ee5db97278afa27e8e423d88098e698819938` |
| [Qwen2.5 0.5B Instruct Q4_K_M](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf) | engine/model.gguf | `74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db` |

**What Git cannot restore.** Back up private/studio.sqlite with its matching private/studio.key, private/owner.key, approved Inbox originals and permission files separately in encrypted storage with the worker stopped. SQLite contains media and job metadata. Account tokens are encrypted, while the whole database is not. Reauthorize connected accounts as needed. Chat history and bookmarks reside in the browser profile. Never commit OAuth files, user tokens, launch tickets, cookies, browsing data, media or model binaries. A clean clone starts without personal state.

## Verification baseline

On 18 December the Windows checkout passed 29 Node tests. The controlled desktop/mobile UI smoke also passed during development. For repeatable tests use an isolated checkout, fresh temporary state and no production credentials.

```powershell
npm test
$env:CHROME_BIN = "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
$env:CHROME_PROFILE_PARENT = Join-Path $env:TEMP 'waypoint-test-profiles'
$env:WAYPOINT_WINDOWS_SMOKE = '1'
npm run smoke:ui
Remove-Item Env:WAYPOINT_WINDOWS_SMOKE
```

The Windows smoke setting is for controlled fixtures only. The browser service and real provider credentials need separate verification. Open /healthz to check service availability, then verify a signed-in tab, Clip Studio profile state, local chat and a harmless export. A green health response alone says nothing about the publishing APIs.

## Repository contents and release history

The public repository is a cleaned source snapshot. Older local Git history, personal trial addresses and operational logs are excluded. The optional Windows downloads in public/ are unsigned build artifacts. Prefer rebuilding them from inspected source. The [Azure notes](azure/README.md) describe an optional migration plan. The [checkpoint](CHECKPOINT.md) preserves earlier test context.

## Private Windows edition

Double-click **Start Waypoint.cmd** to start the server and sign into a new tab. Use **Stop Waypoint.cmd** to stop it. Reopen the launcher for a fresh sign-in if an old tab expires. The service listens on http://127.0.0.1:8747 only. Anyone able to use your Windows files can access this copy. Keep the sibling Waypoint-Local folder private and back it up with the server stopped. Never upload its keys, databases or profiles.


Qwen starts on demand. Other providers require separate configuration and may transmit chat to their services. FFmpeg exports locally. Ordinary links use browser tabs. The embedded browser is optional. Phone access is off. Local publishing uses Google desktop OAuth and direct Meta uploads. Keep the server running and Windows awake for any local jobs. Internet access is required for online sources and campaigns.

### Clip studio and Content Rewards

Choose Sports, Motivation or Gaming and open Content Rewards. Paste a public campaign URL and select **Check before editing**. This only fetches the public page. Verify the budget, approved sources, account, audience, rights, disclosures and draft review requirements on the original campaign. Starter clips have no guaranteed eligibility.

### Set up local automation

The three profiles run independently. Repeat the account and automation steps for Sports, Motivation and Streaming & Gaming. The controls start disabled. Use the Windows launcher. This machine has the Playwright dependency installed. For a fresh checkout, install the locked development dependencies with npm ci before starting the Windows server.

1. Enable YouTube Data API v3 in your own Google project. Create a [Desktop OAuth client](https://developers.google.com/identity/protocols/oauth2/native-app). Place its downloaded JSON at `../Waypoint-Local/private/youtube-client.json` and restart. The redirect goes to http://127.0.0.1:8747/oauth/youtube. Use Connect, sign in yourself, Verify account, confirm the channel and Enable.
2. For Instagram, use a professional account linked to a Facebook Page, a Meta app with Instagram content publishing access, and a valid Meta user token with the appropriate Page and Instagram permissions. Enter the numeric Instagram professional account ID and token only in the local Destinations fields. Use Connect, Verify account and Enable. The worker checks the identity and uses the Facebook Graph API resumable upload flow. It does not require a public media server. Renew expired tokens by reconnecting. Keep private files secure. The encryption key and database are on this laptop.
3. For campaigns, [verify each social account with Content Rewards](https://help.contentrewards.com/en/articles/16746780-connect-your-social-accounts). Choose **Open Content Rewards sign-in** and sign in personally, including any verification. Keep that dedicated browser open. If it fails, use the Chrome helper below. Use automatic submission only where allowed. Read the current campaign brief and check the budget before enabling it.
4. Under Sources choose a topic and one approved MP4 up to 32 MiB, enter credits, select audience and confirm editing and posting rights. Expand **Add an original for automatic clipping**. Enter the title and permission expiry. For a campaign, first paste the campaign URL into Content Rewards, check it, and explicitly select the campaign acknowledgment before approving the file. This authorizes the same campaign for every enabled platform for this file. Enable only eligible destinations. Draft preapproval campaigns require a separate manual workflow. The scheduler never infers permission from a YouTube search or general reuse license.
5. Choose an interval (minimum 15 minutes) and highlight length (3–60 seconds). Clear **Hold each new clip for approval** only for unattended publication. Select **Start local automation** and verify the named destinations. Repeat for each profile. One worker scans available profiles every 15 seconds, with a 15-minute delay between scans per profile. It rechecks file hashes, approval expiry and account IDs before uploading. Locally approved originals remain in `../Waypoint-Local/Inbox`. The optional existing creator library uses approved originals matched against YouTube metadata and has no automatic campaign authorization.
6. Keep Windows awake, online and the server running. Refresh Clip Studio to check receipts. A missing campaign success message or ambiguous publishing response pauses that profile. Check the platform before retrying. [Submit manually](https://help.contentrewards.com/en/articles/15319814-submit-a-video) if necessary and still within 30 minutes of publication. Avoid duplicates. A success message records pending review. Only record approved amounts and payments after checking the dashboard. No payout is guaranteed.

### Chrome helper fallback

Open chrome://extensions in normal Chrome, switch on Developer mode, select Load unpacked and choose the **rewards-extension** directory next to this README. Open the private Waypoint page in that same browser, refresh and use Clip Studio → Content Rewards → Enable Chrome helper. Sign in yourself in the Content Rewards tab. Keep the signed-in Waypoint tab open and active. Reconnect after restarting, session expiry or tab suspension. Disconnect the helper before closing Waypoint. If no sign-in window or active helper is available, campaign posting is held. The helper uses the campaign form, not a private API. It sends a link once, waits for an explicit success message and stops on unknown markup, verification or a timeout. Live account tests are still required. Use a single authorized clip first.

## Cloud edition

The following sections are optional deployment and legacy client references. They do not establish a live endpoint or a free quota. Treat any embedded service address as historical and verify ownership before sending data. For local setup use the Windows instructions above.


Waypoint runs a private Chromium browser on a remote server. Start on Home, open tabs, or switch to AI chat to talk to a hosted model and direct the same browser. The clipping editor and campaign demo are available as optional workflows.

## Architecture and recovery

| Component | Responsibility |
| --- | --- |
| public/index.html, app.js, conversation.js | Browser controls, full-screen chat, optional split view, local history and project folder access |
| server.mjs | Node HTTP service, owner authentication, session lifecycle, action validation and one export at a time |
| chromium.mjs, public-proxy.mjs | Isolated Chromium processes, DevTools control, remote frame capture, DNS checks and outbound host restrictions |
| models.mjs, qwen.mjs | Provider selection, bounded model calls and an on-demand Qwen2.5 0.5B process inside the cloud container |
| inference-gateway.mjs, start-inference.sh | Optional separate CPU machine for compact models, bearer authentication and startup checks |
| mobile.mjs, public/phone.js | Time-limited pairing, save approvals and manual browser handoff |
| clips.mjs | Temporary MP4 upload, FFmpeg motion analysis, encoding, FFprobe validation and cleanup |
| desktop/, local-projects.mjs | Windows WebView2 client and a loopback-only Node preview for generated static sites |
| Connect-Waypoint.ps1, windows-preview.mjs, watch-projects.mjs | Optional companion for a folder connected from the web app |
| pilot.mjs, test/ | Controlled demo pages, model fixtures, navigation and end-to-end regression checks |

The managed service runs a single replica. Browser profiles and pending tasks are ephemeral. A deploy or restart ends active Chromium processes. A valid tab grant can launch a fresh profile. Keep exports and generated projects on a separate device. The repository contains code and configuration examples only. Restore deployment secrets separately using your host's secret manager.

To resume development, use Node 22 or later, run npm ci and npm test, then follow the Docker instructions below. The Docker build retrieves pinned x64 llama.cpp and Qwen GGUF artifacts and verifies their SHA-256 hashes. Inference starts for each Qwen chat request and releases memory on completion. A configured QWEN_SMALL_MODEL takes precedence. The other compact routes require the separate machine, which can sleep. Check each model with a live prompt. The route list alone cannot prove availability.

In the Windows chat sidebar choose Run projects locally and select a folder. The desktop launcher sends generated HTML, CSS and JavaScript through a private pipe to Node. The runner creates a new directory, serves only that project's files on 127.0.0.1 and opens its preview. Disconnect to stop serving. Arbitrary package scripts and backend servers require separate setup.

## Clipping scope

Use **Find videos** with a server-side YOUTUBE_API_KEY for the YouTube Data API v3. It searches eligible Creative Commons metadata over one or seven days, orders by view count and filters cricket keywords. Results are leads. Verify the rights, attribution and original footage separately. Without the key the manual search link opens YouTube in the device browser. The editor requires a separately supplied MP4. See the [YouTube search parameters](https://developers.google.com/youtube/v3/docs/search/list) and [developer policies](https://developers.google.com/youtube/terms/developer-policies).

Open **Clip studio** from the toolbar, type **start clipping**, or open `/#studio` directly in Chrome without allocating remote Chromium. The optional Windows launcher opens the hosted studio in Chrome. Sign in and handle MFA yourself. Publishing uses provider APIs rather than controlling your signed-in Chrome profile.

1. Choose Sports (football, basketball, American football or tennis), Motivation, or Streaming & Gaming. Cricket terms are filtered in metadata. Review the footage yourself because the filter cannot recognize every sport on screen.
2. Supply originals you own or have permission to edit and redistribute. For optional matching, set the server's `YOUTUBE_API_KEY` and name the originals by YouTube video ID with an MP4 extension. Matching selects the highest ranked available match. Discovery reads metadata only. It cannot grant rights or acquire footage. Without matching, a batch processes each selected original. Keep the tab open during rendering.
3. Confirm audience and rights, add credit, choose length and create drafts. Optional captions send the selected audio to Groq Whisper with a server-side `GROQ_API_KEY`. FFmpeg burns timed subtitles into the export. Check speech, crop, title and attribution before assigning. Preview storage holds up to 48 MiB in memory and resets on restart.
4. On a configured server, open **Connect** for each desired platform. Complete provider consent, return, choose **Verify account**, check the channel name and ID, confirm, then enable that destination. The six connections are independent. Changing, disconnecting or toggling a destination holds that profile's queue until explicit reassignment. Disconnect removes the local grant. Revoke remote permissions separately in the provider's settings.
5. Assign drafts and press **Start** or opt into public posting during batch creation. The first eligible post may go out immediately. The interval is 15–10080 minutes per profile. Use Refresh to check receipts. Pause leaves assignments in place and lets an active upload finish. Stop holds the queue and requests cancellation. It cannot undo a post already accepted by a provider. A review state means delivery is uncertain. Check both accounts manually before taking further action.

### Studio deployment

Use a single continuously running server with an HTTPS origin in `WAYPOINT_PUBLIC_URL` (no trailing slash), writable persistent volume at `WAYPOINT_STUDIO_DIR` and an independent random secret of at least 32 characters in `WAYPOINT_STUDIO_KEY`. Compose mounts a named volume at /var/lib/waypoint. A sleeping host delays scheduled work. Do not use ephemeral deployment storage for publishing.

* Enable YouTube Data API v3. Configure a web OAuth client with callback `/oauth/youtube` on that origin, read-only and upload scopes, and server secrets `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET`. Check [YouTube upload restrictions](https://developers.google.com/youtube/v3/docs/videos/insert) before assuming visibility.
* Configure [Instagram Login for professional accounts](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api) with callback `/oauth/instagram`, instagram_business_basic and instagram_business_content_publish. Set `INSTAGRAM_CLIENT_ID`, `INSTAGRAM_CLIENT_SECRET` and a supported `INSTAGRAM_API_VERSION` in vN.N format. Instagram must be able to fetch the temporary delivery URL. Exclude callback and delivery paths from access logs. Reconnect expired grants. Complete provider reviews as required.
* `public/studio.js` calls authenticated routes in `server.mjs`. `studio.mjs` stores AES-GCM encrypted tokens, unencrypted metadata and up to 360 MiB of draft media in SQLite. Protect the volume and back up its database and key separately. SHA-256 fingerprints detect identical originals and exports, not edited copies. The serial scheduler records sending before dispatch, persists each provider receipt and stops on uncertainty. `social.mjs` checks destination identity and implements upload and Reels publishing. Tests in `test/studio.test.mjs` use simulated provider replies. They do not create public posts.

### Phone approvals and starter recordings

Open `/#studio` in the phone browser and enter the owner key there. Choose a profile and **Review drafts**. Preview the clip, check permissions and audience, and approve the named destinations. Remove unwanted drafts. To authorize future matching clips as a batch, turn off **Hold each new clip for approval** before starting the worker. A phone can start, pause or stop a profile without a paired laptop. The phone uses the same owner interface as desktop. There are no push alerts or automatic approvals for Google or Meta consent, MFA or developer review.

The free starter button retrieves one pinned Wikimedia Commons recording per profile. The server checks SHA-256, mutes the audio, adds a headline and holds the export. See [Basketpass](https://commons.wikimedia.org/wiki/File:Basketpass.webm), [Flight over clouds](https://commons.wikimedia.org/wiki/File:Flight_over_clouds.webm) and [Effect of drag force](https://commons.wikimedia.org/wiki/File:EffectofDragForce.webm). The CC0 dedication applies to the contributor's rights. Review other rights such as game content and likenesses before publication. These three samples are finite. An ongoing feed requires a library.

On a 500 MB volume, the queue limits draft payloads to 360 MiB to leave room for the SQLite journal and metadata. Initialize the studio subdirectory with node ownership before running the server as node. The container bootstrap can initialize that fixed directory and drops privileges before Node runs. Keep the studio encryption key across deployments. Sleeping hosts can delay scheduled work until the next wake.

### Unattended playlist workflow

The server can run without an open browser. Keep one worker awake with the persistent storage and provider settings above. Set `YOUTUBE_API_KEY` and `WAYPOINT_LIBRARY_URL` to a trusted creator's HTTPS directory ending in a slash. Use a dedicated host with restricted write access. The worker reads approved.json and original MP4s from the same directory. Reads use HTTPS without authentication, redirects, nonstandard ports or private addresses. Use only media that can be served this way. Never put credentials in the directory.

Example approved.json entry for a creator who grants editing and cross-platform publishing rights for a whole playlist, including audio. Replace the example identifiers and expiration. Add a separate rule for each topic, up to six playlists per profile.

```json
[
  {
    "playlist": "PL_REPLACE_WITH_PLAYLIST_ID",
    "channel": "UC_REPLACE_WITH_OWNER_ID",
    "topic": "tennis",
    "authorized": true,
    "credit": "Creator name and required attribution",
    "kids": false,
    "expires": "2027-01-01T00:00:00Z"
  }
]
```

Use football, basketball, american or tennis for Sports, motivation for Motivation and gaming for Streaming & Gaming. Set kids to match the actual audience. Only use a blanket grant if it covers every eligible item. For individual permissions replace playlist with video (11-character ID) and sha256 (lowercase digest of the original). Keep no more than 500 rules. The rights holder or their publishing system supplies originals named VIDEO_ID.mp4 up to 32 MiB. The [playlist API](https://developers.google.com/youtube/v3/docs/playlistItems/list) and [video API](https://developers.google.com/youtube/v3/docs/videos/list) supply identifiers and metadata. [YouTube policies](https://developers.google.com/youtube/terms/developer-policies) restrict downloading audiovisual content. Waypoint never extracts streams.

In each profile verify and enable the intended destinations, set duration and interval, then choose **Start cloud automation**. The worker checks the first 50 entries in each playlist in playlist order and requires a public processed video from the named channel. Keep recent entries first. It tries up to 50 matching files per scan, skipping missing files. It renders one new match when the queue is empty and due, and checks the grant and playlist membership before each upload. An empty scan or source error waits 15 minutes. Review state stops the profile. Pause stops future scans and leaves assignments intact. Use Start cloud automation again to resume discovery. Stop or changing destinations requires reassignment of pending drafts. Signing out does not stop the worker.

### GPT-OSS chat

In AI chat choose **GPT-OSS** and enter a Groq key in the dedicated dialog. Waypoint checks the provider catalog and enables the available 20B and 120B options. The tab sends the key to the Waypoint server for selected GPT-OSS requests. It stays out of browser storage and history. Disconnect or end the session to clear it. A server key is an alternative. Availability and quotas depend on [Groq](https://console.groq.com/docs/models). Do not paste keys in messages or commit them.

## Windows browser preview

Download Waypoint for Windows from the website or extract public/waypoint-windows.zip into a folder and run Waypoint.exe on x64 Windows with the Microsoft Edge WebView2 Runtime. This unsigned preview uses the system Chromium runtime to render ordinary tabs locally. This source release points the Windows client and Clip Studio shortcut at the local service on port 8747. Start the server first. The separate cloud deployment requires its own verified endpoint. No separate GPU or model download is needed on the laptop.

The top address bar and new-tab search support DuckDuckGo, Google and Bing. Use AI chat to select the model, attach a short text file, dictate where supported and pin conversations. The optional Browse composer handles explicit Open and Search commands in the selected desktop tab. Desktop chat does not read arbitrary page text. History and bookmarks live in the device profile. Desktop chat supports the Waypoint owner key or a personal OpenRouter API key. OpenRouter chat lists only current :free IDs with zero input and output pricing. The key stays in process memory. The cloud workspace still requires the Waypoint owner key. Public account registration is not implemented.

To rebuild, extract the Microsoft.Web.WebView2 1.0.4370.26 NuGet package into a development folder, then run desktop/build.ps1 with -Sdk and -Destination. The output includes the runtime loader and Microsoft's distribution notices. The desktop UI passed isolated interaction tests. This test environment blocked the native WebView2 renderer during the executable smoke test. Verify the portable package on normal Windows before public release.

## Open Waypoint

Every new tab opens a Waypoint start page. Type a website or search term, select a bookmark, or open AI chat. Bookmarks and recent sites use the site origin on this device. Use **Clear recent sites** on the start page to clear the list.

In AI chat, **Run as browser task** sends the instruction to the chosen model. Waypoint substitutes placeholders for HTTPS addresses and checks up to six proposed actions before running them. Supported actions open supplied addresses, follow a named visible same-site link, find text, scroll, and navigate history. The provider receives the instruction without page contents or cookies. The task can be paused between steps or stopped from the chat composer.

For phone input, pair the phone, take over the cloud browser, and choose **Continue on paired phone**. The phone can tap the live page, type, scroll and send navigation keys. The five-minute grant ends on Finish, desktop interaction, revocation or expiry. This controls the remote Chromium tab. Hardware passkeys still depend on the sign-in provider's own cross-device support.

For local websites, download the Windows companion from AI chat and extract it. On a Windows machine with Node.js 22 or newer, run `Connect-Waypoint.ps1`, then choose the same folder in **Connect project folder**. Newly saved projects open in a standard VS Code installation. **Open local preview** uses a loopback server on the laptop. Closing the companion stops previews and folder monitoring.

The optional server secret `GROQ_API_KEY` enables the Groq gpt-oss 20B and Qwen3.8 27B routes when their explicit model aliases are unset. The Groq credential is sent only to Groq. Verify the account's free plan and limits before connecting it. The Liquid LFM3 1.7B route uses the LFM 1.0 weight license and has its own provider data terms. [Groq limits](https://console.groq.com/docs/rate-limits) · [Liquid free endpoint](https://openrouter.ai/liquid/lfm-3-1.7b:free)

Type **start clipping** to open the editor. Select a reusable MP4 up to 32 MiB. **Auto highlight** samples two frames per second over the first ten minutes, measures changes in brightness, and selects the requested window with the most sustained motion. The 720 × 1280 H.264 export keeps the whole frame over a blurred background and includes AAC audio when present. Preview or download the result. Motion scoring can favor camera movement over meaningful action. **Manual trim** uses stream copying, so the start depends on keyframes. Temporary files are removed after export.

DeepSeek V4 Pro uses its own `DEEPSEEK_V4_PRO_MODEL` configuration. It requires a hosted endpoint with that model. [DeepSeek model card](https://huggingface.co/deepseek-ai/DeepSeek-V4-Pro)

Use **Connect project folder** in AI chat in a desktop browser that supports directory selection. The first complete HTML website saves in a new project folder. During the same page session, a follow-up in that chat updates its index.html and saves the prior version as a revision file. When Waypoint detects an outside edit, it saves the new response in another folder. Under **Phone approvals**, scan the pairing code or open the private pairing link on your own phone within two minutes. Once paired, each direct save waits for your decision. **Disconnect phone** revokes that pairing. During save approval the phone sees the request and folder name. Starting manual handoff also shares the live remote tab with that phone for five minutes.

Use the plus button above the address bar for up to three cloud tabs. From chat, try `Go to https://example.com and find documentation`, or `Find documentation on this page`.

**Home** opens the cloud browser. **AI chat** uses the full workspace with conversation history on the left. Select **Show browser** for a split view. Enter the Waypoint access key once to connect both. Messages are sent to the chosen provider when you press **Send**. History stays in this browser's storage. Code is rendered as text, and full HTML documents can be downloaded. The phrase **start clipping** opens the video editor.

OpenRouter availability and quotas must be checked independently. The requested gpt-oss, Qwen, DeepSeek and GLM-5.2 routes require providers that offer those exact models. Groq documents free API access for gpt-oss and a Qwen model with a Groq credential. Its limits and model list are independent of OpenRouter. [Groq rate limits](https://console.groq.com/docs/rate-limits) · [Groq supported models](https://console.groq.com/docs/models) · [OpenRouter model catalog](https://openrouter.ai/models?pricing=free)

Use the HTTPS address and private access key from your deployment. Opening `public/index.html` directly shows launch guidance because that file has no browser service behind it. On the website, choose **Open browser** and select a sample task in the prompt pane. **Take over** enables the address, demo page selector, and manual keyboard controls. **Read page text** shows the current demo page in a form that can be read, selected, or magnified independently of the screenshot.

During a connection loss, Waypoint pauses controls, shows the last frame, and retries. It refreshes the session state before enabling controls again. After sign-in the server issues an eight-hour Secure, HttpOnly, SameSite=Strict cookie bound to the tab identifier. Reloading reuses that grant. End session clears it. The raw owner key is never saved to browser storage.

## Run and verify

Node 22 or newer runs the app. Chromium must be installed wherever the backend runs. The laptop only needs its normal web browser for a deployed instance.

```sh
npm test
export CHROME_BIN=/usr/bin/chromium
npm run smoke
npm ci
npm run smoke:ui
```

The router tests use fixture responses for ten combinations of model and task. The first smoke starts an authenticated app and Chromium, checks screenshots and actual navigation, exercises pause, resume, cancel, and takeover, and verifies that sample password entry stays out of action history. It also verifies concurrent retries of a browser start open one session. The Playwright smoke covers direct-file guidance, the desktop prompt flow, offline recovery, same-session reload, a lost action response, and mobile touch and keyboard controls.

The test-only setting `WAYPOINT_WINDOWS_SMOKE=1` allows trusted fixture tests to run when the Windows execution environment prevents Chromium's renderer from starting in its nested sandbox. Never use the flag as a deployment setting. The server's normal startup uses sandboxed Chromium, and the Linux container requires it. To run the Windows fixture, set `CHROME_BIN` to the existing Chrome executable and `CHROME_PROFILE_PARENT` to a writable scratch folder.

## Preview a project on Windows

This optional local starter uses Node.js 22 or newer. Run it from the source folder with an existing workspace that you choose.

```powershell
node .\windows-preview.mjs --workspace "C:\path\to\my-workspace" --name "Trail Notes" --description "A guide to weekend hikes" --open-code
```

The starter creates a new project folder, prints a local preview link, and opens the folder in a standard VS Code installation if you include `--open-code`. Edit the HTML or stylesheet and refresh the preview. Press Ctrl+C to stop. Existing projects are protected from overwrite. This starter is operated from your own terminal. Pairing it with Waypoint and sending approved work from the prompt pane are still pending.

## Deploy an owner-only pilot

Use an authorized Linux host with Docker Compose, kernel support for unprivileged user namespaces, and a TLS reverse proxy. Allow about 2 GiB of host RAM for the service and operating system. Start with one application instance. Sessions live in memory and expire 20 minutes after the last user control event. A fresh application instance starts with fresh browser profiles.

```sh
node prepare-host.mjs
read -rsp 'New Waypoint access key: ' WAYPOINT_OWNER_TOKEN
echo
export WAYPOINT_OWNER_TOKEN
docker compose build
docker compose run --rm waypoint node --test test/models.test.mjs test/public-proxy.test.mjs test/browser.smoke.mjs
docker compose up -d
curl --fail http://127.0.0.1:8080/healthz
```

Use a unique randomly generated access key of at least 24 characters. Put the application behind the host's HTTPS reverse proxy, forwarding to `127.0.0.1:8080`. The loopback bind keeps the backend port off the public interface. Keep Authorization and request bodies out of proxy and service logs. Keep host secrets out of the image, and restrict access to the Docker daemon. On the HTTPS URL, open a session with the Waypoint access key, run each sample, take over, navigate to the demo sign-in page, then end the session.

The Compose service uses an unprivileged user, sandboxed Chromium, a verified upstream seccomp policy, a memory ceiling, read-only container files, and temporary writable space. The Chrome debugging pipe stays inside the Linux process tree. Platforms that force Chromium to run with its sandbox disabled are incompatible with this deployment. [Playwright's container sandbox documentation](https://playwright.dev/docs/docker#crawling-and-scraping)

For managed hosting, `WAYPOINT_VERIFY_SANDBOX=1` makes startup verify that Chromium can open before serving the health endpoint. Set `WAYPOINT_SESSION_LIMIT=1` to cap the backend to one Chromium session. Set the host's readiness check to `/healthz`.

### Manual public browsing

Set `WAYPOINT_USER_PUBLIC_HOSTS=1` to allow the owner to open an exact public HTTPS host by typing it in the address bar in manual control. That session permits its typed hosts and any preconfigured hosts. Links or redirects to other hosts are blocked until the owner types their addresses. The proxy still rejects private, special-use, and mixed DNS results and pins each connection to an approved public address.

Leave `WAYPOINT_PUBLIC_HOSTS` empty to serve only the four demo pages. To enable public browsing, set it on the service to a comma-separated list of exact HTTPS hostnames. Use **Take over**, then enter a full HTTPS address. During public browsing, the session stays in manual control until it is ended. The address display shows the site origin. URL paths and query parameters, cookies, and fields stay out of history and model requests. Login and verification are done in the browser by the owner. Pop-ups and downloads are disabled. For redirects, login providers, and subresources, approve the required hostnames individually.

The browser uses a loopback proxy that accepts only approved HTTPS tunnels. It checks IPv4 DNS answers and dials the approved address directly, blocking private, loopback, link-local, shared, special-use, and known metadata addresses. The demo still uses intercepted fixture documents. Apply the deployment network's private-network deny rules as another boundary when enabling public browsing. The Windows fixture sandbox workaround cannot be used with public browsing. [IANA IPv4 Special-Purpose Registry](https://www.iana.org/assignments/iana-ipv4-special-registry)

### Verify the deployed URL

Supply the access key through the environment and run `WAYPOINT_URL=https://your-waypoint-host node verify-deployment.mjs`. The script opens a real Chromium session, checks both synthetic workflows, tests takeover, and closes the session. Set `WAYPOINT_SMOKE_PUBLIC=https://example.com/` only when that controlled example hostname has been approved on the host. Set `WAYPOINT_SMOKE_MODELS` to comma-separated route IDs only when you authorize live requests to the configured provider. The route IDs are `gpt-oss`, `qwen`, `deepseek`, `mistral`, `llama`, `glm`, `gemma`, and `nemotron`.

### No-cost hosting option

An OCI Always Free Linux VM is a candidate for the existing container deployment, subject to region and capacity. The account holder completes Oracle's identity and card verification. Keep the service on Always Free resources and use an authorized SSH connection for setup. Cloudflare Browser Run's free plan has a 10-minute daily browser allocation and would require a different runtime from this bundle. [Oracle Cloud Free Tier](https://www.oracle.com/cloud/free/faq/) · [Cloudflare Browser Run limits](https://developers.cloudflare.com/browser-run/limits/)

Use the demo sign-in form with synthetic data. Waypoint does not send typed browser input, URLs, screenshots, cookies, or raw command text to model providers. The backend locally recognizes the two pilot intents and sends the selected sample task and synthetic rules/assets to the selected endpoint. Only one validated function call can change the page. Model notes are displayed as drafts with text rendering. Actual login, recovery, verification, MFA, and CAPTCHAs stay in the user's control.

## Model routes

The default **Pilot fixture** needs no provider and runs locally on the deployed backend. Open-weight routes start as **Setup required**. Once configured, the picker displays **Configured · unverified**. Run the live smoke test to verify availability and tool calling.

| Route | Suggested self-hosted model ID | Weight terms |
| --- | --- | --- |
| gpt-oss 20B | `openai/gpt-oss-20b` | [Apache 2.0](https://openai.com/index/introducing-gpt-oss/) |
| Qwen3 8B | `Qwen/Qwen3-8B` | [Apache 2.0](https://huggingface.co/Qwen/Qwen3-8B) |
| DeepSeek V3.2 | `deepseek-ai/DeepSeek-V3.2` | [MIT](https://huggingface.co/deepseek-ai/DeepSeek-V3.2) |
| Mistral Small 3.2 | `mistralai/Mistral-Small-3.2-24B-Instruct-2506` | [Apache 2.0](https://huggingface.co/mistralai/Mistral-Small-3.2-24B-Instruct-2506) |
| Llama 3.3 70B | `meta-llama/Llama-3.3-70B-Instruct` | [Llama 3.3 Community License](https://huggingface.co/meta-llama/Llama-3.3-70B-Instruct) |
| GLM-5.2 | `zai-org/GLM-5.2` | [MIT](https://huggingface.co/zai-org/GLM-5.2) |
| Gemma 4 | `google/gemma-4-31B-it` | [Apache 2.0](https://huggingface.co/google/gemma-4-31B-it) |
| Nemotron 3.5 Lightning | `nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-NVFP4` | [OpenMDW-1.1](https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Lightning-30B-A3B-NVFP4) |
| Nemotron 3.5 Super VL | `nvidia/nemotron-3.5-super-vl:free` on OpenRouter | [Model weights and free endpoint terms](https://openrouter.ai/nvidia/nemotron-3.5-super-vl:free) |

Set `MODEL_BASE_URL` to a remote OpenAI-compatible HTTPS API base, including its API prefix (commonly `/v1`). Set `MODEL_API_KEY` as a server secret. Set one or more model aliases in `GPT_OSS_MODEL`, `QWEN_MODEL`, `DEEPSEEK_MODEL`, `MISTRAL_MODEL`, `LLAMA_MODEL`, `GLM_MODEL`, `GEMMA_MODEL`, or `NEMOTRON_MODEL`. Use the exact ID returned by the provider. Native Node hosting also accepts per-model `<PREFIX>_BASE_URL` and `<PREFIX>_API_KEY` overrides. Set `MODEL_ALLOW_KEYLESS=1` only for an owner-managed authenticated network endpoint that requires no API key. The endpoint must return OpenAI-style `tool_calls` from chat completions. Configure the serving stack's model-specific tool parser when needed. Enabling use of a remote endpoint applies that provider's availability, billing, data handling, and terms independently of the weight license. Waypoint's login and router do not need ChatGPT Plus. [vLLM tool calling](https://docs.vllm.ai/en/latest/features/tool_calling/)

## Technology choices

| Building block | Decision |
| --- | --- |
| Chromium and Playwright | Use Chromium DevTools for the small runtime command set. Playwright covers the website smoke test and supplies a documented container sandbox profile. [Playwright Docker](https://playwright.dev/docs/docker) |
| Browser Use | Its MIT-licensed framework supports open-ended browser tasks. The current upstream agent uses a Python REPL and raw DevTools access. The pilot uses a small validated action set for the controlled pages. [Browser Use](https://github.com/browser-use/browser-use) |
| LiteLLM | A self-hosted OpenAI-compatible gateway is useful if several inference hosts need one address, virtual keys, or budget limits. The app can point at it without an extra runtime dependency. [LiteLLM documentation](https://docs.litellm.ai/docs/) |
| OpenRouter | An optional managed runtime endpoint that brokers inference with provider-specific model IDs. Use its provider terms and model availability when configuring a route. [API](https://openrouter.ai/docs/api_reference/overview) · [Terms](https://openrouter.ai/terms) |
| OmniRoute | A self-hosted model gateway that needs provider accounts or upstream endpoints. Waypoint can continue using its current OpenAI-compatible connection for the hosted pilot. [OmniRoute](https://github.com/cheaper-inference/OmniRoute) |
| Cocoon | A decentralized network for confidential AI inference. Its Telegram channel says apps pay GPU operators in TON. Waypoint still needs a separate browser host. [Architecture](https://cocoon.org/architecture) · [Cocoon channel](https://t.me/s/cocoon) |
| OmniParser | A possible meaning of “Omni.” It parses screenshots into GUI elements. It addresses a different problem from model routing, and the pilot already has fixed browser actions. The intended meaning of “Omni” remains unconfirmed. [Microsoft OmniParser](https://github.com/microsoft/OmniParser) |



### Compact cloud models

Choose **Qwen2.5 0.5B Instruct**, **DeepSeek R1 Distill Qwen 1.5B**, or **GLM Edge 1.5B Chat** in AI chat. These routes previously ran on a cloud CPU box and shared a single inference slot. Prefer short chats. These routes provide text chat. Native pilot tool calling has not been verified. Hosted availability depends on the Railway trial and the development box staying awake.

The inference deployment uses llama.cpp b13132, a single loaded model, a 2048-token context, two threads and an authenticated gateway. Run llama-server on loopback port 8181 with models-dir containing the three files renamed qwen-small.gguf, deepseek-distill.gguf and glm-edge.gguf. Use --models-max 1 --no-webui --no-warmup -c 2048 -t 2 -np 1 --cache-ram 0. Run inference-gateway.mjs with INFERENCE_KEY_FILE pointing at a private key file on the same box, and set COMPACT_BASE_URL and COMPACT_API_KEY on the website. Expose only the gateway over HTTPS. Exact weight sources follow.

- [Qwen2.5 official GGUF, q4_k_m](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67)
- [DeepSeek R1 Distill Qwen, community Q4_K_M quantization](https://huggingface.co/bartowski/DeepSeek-R1-Distill-Qwen-1.5B-GGUF/tree/9cc28b17e86fa2415fcb070f8ee5ec27c965aa61)
- [GLM Edge official GGUF, Q4_K_M](https://huggingface.co/zai-org/glm-edge-1.5b-chat-gguf/tree/5fee502f1f6312dde56281cc8c5c0db2254198a9)



### Private browser service

The Railway deployment uses a separate private Chromium service named waypoint-browser on port 8080 bound to :: with WAYPOINT_VERIFY_SANDBOX=1. Keep it private. Configure a distinct random WAYPOINT_OWNER_TOKEN there and supply that same secret as WAYPOINT_BROWSER_KEY on the main server only. Restart both when rotating. Only session and phone operations travel over this internal route. Provider chat credentials, publishing tokens and the SQLite volume stay on the main server. Configure browser host policies on the browser service. Every service uses the workspace resource allowance. Without WAYPOINT_BROWSER_KEY a single host runs Chromium directly and must support its sandbox.
