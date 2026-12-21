# Native shell contract

Installed shells and the live web app update independently. Keep existing
markers, events, parameters, storage keys and message handler names compatible;
add new entries instead of renaming or removing old ones. Shell markers affect
UI only: Clerk and API authorization still apply to every request.

## User-agent markers

Append the marker to the normal WKWebView user agent before the first request.
Do not replace the user agent with a spoofed browser identity.

| Marker | Shell | Web behavior |
| --- | --- | --- |
| `SWTTRNativeTabs` | iOS | Hide web primary navigation; retain the header menu and native bottom padding. |
| `SWTTRNativeMac/1` | macOS, contract version 1 | Hide the web sidebar and bottom tabs at every width; retain the header menu and native bottom padding. |
| Neither | Browser | Keep the existing responsive sidebar, tabs and header. |

The Mac marker must be a separate whitespace-delimited token. If both markers
appear, Mac wins. Detection lives in `src/lib/native-shell.ts` and the client
hook `src/hooks/useNativeShell.ts`. The root server layout supplies the detected
shell through context, so native navigation is absent from the first HTML and
stays absent during hydration. The root ClerkProvider hides social buttons,
the divider and connected-account actions across auth pages, invite modals and
UserProfile. Email code and password stay in the web view. This appearance setting does not disable
OAuth providers on the Clerk instance. Passkey behavior and Clerk bot protection
still need native device verification under #146 and #137.

Protected native page requests use the app's own `/sign-in`, with a validated
`redirect_url`, rather than Clerk's hosted Account Portal. The auth pages keep
that destination when switching between sign-in and sign-up. APIs keep their
existing auth responses. See [outing-contract.md](outing-contract.md#sign-in-and-wardrobe-return)
for the supported return actions and sessionStorage limitations. Shells must
retain the originating web view through same-tab email-code verification.

## Window events

| Event | Direction | Meaning |
| --- | --- | --- |
| `openPreferences` | Mac shell → web | `window.dispatchEvent(new Event("openPreferences"))` opens Header's existing Settings drawer on pages that render Header. Repeating it while open does not create another drawer or replace the focus-return target. Ignored outside the Mac shell. |
| `gearUp` | iOS shell → web | Ask Gear up to submit its form, subject to its existing validation and loading guards. This legacy event remains supported; the Mac app uses the page action. |
| `navigatePlanAhead` | iOS shell → web | Show Gear up's Plan Ahead form. |
| `activityChange` | Web → iOS shell script | `CustomEvent` with `detail: { name, value }`; synchronize the chosen activity. Not a command to generate advice. |

The Mac Settings… menu (⌘,) dispatches `openPreferences` into the current page.
An open web menu closes and returns focus before the Settings drawer opens;
repeated events during that transition are ignored.
No calculation or advice generation moves into the native shell.

## Query parameters and storage

- `/?gearUp=1`: legacy iOS fallback when Gear up is not the current page. The
  current page opens its form; loading the URL does not submit advice.
- `/?mode=planAhead`: load the Plan Ahead form.
- `swttr-last-activity` in localStorage: the selected activity value, read by
  the iOS shell's activity script when a page starts. It contains no advice.
- `/trips/saved`: Saved on this device, the trip briefs saved for offline use
  (#214). It's public, never redirects to sign-in, and reads only the web
  view's IndexedDB. Its service worker (scope `/trips/saved`) opens it with no
  connection once the shell allows service workers through App-Bound Domains;
  #146's offline view is meant to link here. See
  [trip-offline-brief.md](trip-offline-brief.md#iphone-app-146).

Native navigation follows `/`, `/trips` and its nested routes, and `/wardrobe`,
as defined in `src/components/AppNavigation.tsx`. Other pages clear the native
primary destination selection.

The Mac shell stores the last successful page in `swttr-mac-last-page` in
UserDefaults. Restoration requires the same origin and excludes auth paths,
`/trips/invite/...` bearer links, and credential-bearing query/fragment
parameters. The Mac Feedback menu opens `/feedback` in the default browser;
the server controls the current form destination without a binary update.

## Script message handlers

The current iOS shell registers `swttrActivityChange`. Its injected script sends
`{ value, iconPngDataUrl, source, eventId, userInitiated }`; the shell checks the
frame host before accepting it. Bootstrap synchronization is not a user action.

The iOS shell also registers two reply handlers (`WKScriptMessageHandlerWithReply`)
from #147. Their scripts live in `apple/SWTTRShellKit/Sources/SWTTRShellKit/Resources/`
and are injected at document start, in the main frame and the page's content
world. The web needs no changes: it keeps calling the standard APIs, and a
browser without the shell behaves as before. The Mac app can reuse both (#138).

| Handler | Script | Replaces | Message | Reply |
| --- | --- | --- | --- | --- |
| `swttrGeolocation` | `geolocation-bridge.js` | `navigator.geolocation` | `{ enableHighAccuracy, timeout, maximumAge }`, in milliseconds; `null` means no limit | `{ coords: { latitude, longitude, accuracy, altitude, altitudeAccuracy, heading, speed }, timestamp }`, or `{ error: { code, message } }` |
| `swttrShare` | `share-bridge.js` | `navigator.share` and `navigator.canShare`, only when missing | `{ title?, text?, url? }`, `url` absolute `http(s)` | `{ outcome: "shared" \| "cancelled" \| "failed" \| "notAllowed" \| "busy" }` |

- **Who may call them.** Only the main frame of a page on the shell's own hosts,
  over HTTPS (HTTP only for a loopback dev server). Other frames and hosts,
  Clerk's included, get the denial reply: `{ error: { code: 1 } }` or
  `{ outcome: "notAllowed" }`. The shell never asks for location or opens the
  share sheet for them.
- **Location.** The script resolves with an object shaped like
  `GeolocationPosition` and reports errors shaped like
  `GeolocationPositionError`, constants included. CoreLocation is asked for a
  fix to a hundred meters. The first request asks for when-in-use permission
  with the app's `NSLocationWhenInUseUsageDescription`, so the person sees only
  the system prompt. Requests that arrive while a fix is coming share it.
  `timeout` starts once permission is granted, as in browsers. Denied or
  restricted is code 1; Location Services off or no fix is code 2; a timeout is
  code 3. `watchPosition` reports one position, and `clearWatch` drops it if it
  hasn't arrived yet.
- **Sharing.** The share sheet gets the URL, or the text when there's no URL.
  `share()` resolves when the person shares. Closing the sheet rejects with an
  `AbortError` `DOMException`, which the web already treats as nothing
  happening. Other outcomes reject with `NotAllowedError` (`notAllowed`),
  `InvalidStateError` (`busy`, a share already open) or `DataError` (`failed`),
  and the web falls back to copying the link. `canShare()` applies the Web Share
  API's checks; files aren't supported.

## Links, dialogs and failed loads (iOS, #146)

These don't need web changes; they describe what the iOS shell does with
ordinary web behavior. The rules live in `apple/SWTTRShellKit`
(`SWTTRNavigationPolicy`, `SWTTRExternalOpener`, `SWTTRLoadFailure`,
`SWTTRProcessRecovery`) and are tested there.

- **New windows** (`target="_blank"`, `window.open`) on SWTTR's own hosts or
  Clerk's load in the same tab; the shell never opens a second web view. Other
  `http(s)` hosts open in a Safari sheet, and closing it returns to the same
  page. `maps.apple.com` links open the Maps app instead.
- **Other schemes** (`mailto:`, `tel:`, `sms:`, `maps:`) open their system app
  when the person taps a link in the page itself. Script redirects and links
  inside embedded frames can't launch another app.
- **`alert`, `confirm` and `prompt`** show native alerts. `prompt` has a text
  field filled with its default text. Only pages on SWTTR's own hosts can show
  them; embedded frames from other hosts get the default answer (`false` or
  `null`) without a dialog.
- **Failed loads.** Not connected, timed out, host not found, can't connect
  and connection lost show "Can't reach SWTTR" with Retry, which loads the
  failed page again. Other load errors show the same view with a different
  message. Cancelled navigations (`NSURLErrorCancelled`, WebKit 102) are
  ignored. Debug builds first fall back once from a stopped local dev server
  to the remote site.
- **Web content process crashes** reload the page once. A second crash within
  30 seconds shows "This page stopped responding" with Retry instead.

The offline view doesn't link to `/trips/saved` yet: the page can't open
without a connection in the app until the shell adopts App-Bound Domains (see
[trip-offline-brief.md](trip-offline-brief.md#iphone-app-146)).

## Links, dialogs and failed loads (iOS, #146)

These don't need web changes; they describe what the iOS shell does with
ordinary web behavior. The rules live in `apple/SWTTRShellKit`
(`SWTTRNavigationPolicy`, `SWTTRExternalOpener`, `SWTTRLoadFailure`,
`SWTTRProcessRecovery`) and are tested there.

- **New windows** (`target="_blank"`, `window.open`) on SWTTR's own hosts or
  Clerk's load in the same tab; the shell never opens a second web view. Other
  `http(s)` hosts open in a Safari sheet, and closing it returns to the same
  page. `maps.apple.com` links open the Maps app instead.
- **Other schemes** (`mailto:`, `tel:`, `sms:`, `maps:`) open their system app
  when the person taps a link in the page itself. Script redirects and links
  inside embedded frames can't launch another app.
- **`alert`, `confirm` and `prompt`** show native alerts. `prompt` has a text
  field filled with its default text. Only pages on SWTTR's own hosts can show
  them; embedded frames from other hosts get the default answer (`false` or
  `null`) without a dialog.
- **Failed loads.** Not connected, timed out, host not found, can't connect
  and connection lost show "Can't reach SWTTR" with Retry, which loads the
  failed page again. Other load errors show the same view with a different
  message. Cancelled navigations (`NSURLErrorCancelled`, WebKit 102) are
  ignored. Debug builds first fall back once from a stopped local dev server
  to the remote site.
- **Web content process crashes** reload the page once. A second crash within
  30 seconds shows "This page stopped responding" with Retry instead.

The offline view doesn't link to `/trips/saved` yet: the page can't open
without a connection in the app until the shell adopts App-Bound Domains (see
[trip-offline-brief.md](trip-offline-brief.md#iphone-app-146)).

## Verification

Web tests cover marker precedence, Mac navigation at 700px and 1280px, browser
chrome at 390px, 768px and 1280px, the Settings event and focus restoration,
server auth appearance, safe returns and native protected-page redirect options.
`src/lib/native-shell-bridges.test.ts` runs both bridge scripts against stubbed
message handlers, and ShellKit's tests cover the native message types, origin
checks, error mapping and location requests with a fake CLLocationManager.
They do not verify WKWebView sign-in, bot protection, device location or sharing.

For visual QA, append `SWTTRNativeMac/1` in Chrome DevTools → Network conditions
→ User agent, reload, then check 1280×800 and 700×800. Dispatch the Settings
event above. Remove the marker and check 390×844, 768×1024 and 1280×720;
append `SWTTRNativeTabs` to compare iOS chrome. Real Mac app verification belongs
to #137; [macos/README.md](../macos/README.md) documents the SwiftUI shell build
and runtime acceptance checks. The Mac and iOS shells share `apple/SWTTRShellKit`;
[ios/README.md](../ios/README.md) documents the iOS build.
