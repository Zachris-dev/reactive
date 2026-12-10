# Direct two-app opposed rolls — experimental first milestone

This prototype allows **two Dice Roller applications** to perform an opposed Reactive roll without a GM app, Character Server, internet signaling service, or cloud account.

**Status:** experimental, locally paired, not authenticated. This page is **separate** from the established single-player roller and is not yet a production campaign session.

## Run

From the repository root:

```bat
npm install
npm run build:web
```

Serve `apps/dice_roller/web/` using a local HTTP server (e.g.
`python -m http.server 8000 --directory apps/dice_roller/web`) and open
`http://localhost:8000/opposed.html` in two browser windows on the
same computer, or serve over a suitable local network with browser
security requirements met. WebRTC and browser crypto APIs require
secure contexts; arbitrary `http://192.168.x.y` addresses may not
work without HTTPS.

A: choose your skill; **Create offer**; copy the full connection description to B.
B: paste it; **Accept offer and create answer**; copy the answer to A.
A: paste B's answer; **Accept answer**. Wait until both display Connected.
B enters and saves a skill; A sees B's skill, then starts the contest.

The two apps exchange SDP descriptions manually as a first step. No
external STUN/TURN/signaling servers are configured; same-LAN connectivity
is the target and some network layouts will not permit a direct connection.
**The SDP exchange must be through a trusted channel**: WebRTC encryption
does not authenticate the real-world identities of two people when
untrusted signaling can substitute connection fingerprints.

The coordinator (side A) advances the existing shared
`startOpposedSession` / `advanceOpposedSession` engine. Side B supplies
its own random dice after receiving an explicit request; the original
B response is persisted and reused if a request is duplicated. A uses its
own dice generator. Both apps show the shared contest state and returned
outcomes. During this milestone Edge is **declined by default**, and a
Risk contest **reuses the current base skills** rather than prompting
both players to choose a new skill. This is a deliberate **prototype
limitation**, not a change to the Reactive rules.

## Reliable message delivery

`packages/communications/reliable-peer.mjs` accepts a transport adapter
(`send`) and persistent key/value store (`load` / `save`).
It serializes outgoing operations with IDs, retransmits unacknowledged
messages, and sends application acknowledgments *after* the receiver
handler has saved its state. The browser uses per-tab localStorage to
preserve the current contest and pending outgoing messages on reload.
The sender does **not** generate fresh dice when retransmitting the
same operation.

The queue and inbox are scoped to one app tab. Closing the browser
does not destroy localStorage, but browser data clearing or private-mode
termination can. Reconnection after an actual WebRTC failure requires
another manual offer/answer pairing. The UI distinguishes disconnected
links and pending acknowledgment counts; there is no misleading
automatic reauthentication.

Limitations before production:
- No persistent cryptographic participant identity, campaign roster or
  permissions; do not interpret an SDP pairing as account authentication.
- No automatic LAN discovery, background reconnection, Bluetooth fallback,
  server relay, GM coordination or persistent encounter log.
- The prototype has a bounded 4,096-ID inbox, not an unlimited durable
  global event ledger. The localStorage handler/save and acknowledgment
  are not a transactional database commit; fully crash-atomic exactly-once
  game-effect application still needs a transactional event store.
- The coordinator can misreport results if malicious; a full implementation
  should verify the replayed dice/event transcript in both clients.
- There is no completed UI for manually supplying rolls, selecting new
  Risk skills, or accepting/declining Edge. The existing full rules engine
  supports these functions.
- Transport and failure behavior has unit tests, but browser-to-browser
  WebRTC behavior needs an automated two-browser integration test.

## Tests

```bat
test.cmd peer
```

Or `npm run test:peer`. These tests simulate dropped messages,
lost acknowledgments, temporary partitions, process restarts,
bidirectional rolls and multiple independent peer pairs (including
GM-to-GM equivalents). The transport implementation does not distinguish
player or GM roles.

Next milestone: two browser instances with automated pairing in an
isolated LAN test, then real identity/campaign permissions and a
complete interactive opposed-roll UI.
