# Posy between two computers

One computer starts the server, both open the same address, and each sees the other's robot move.
What it sends is a pose of the loopback demo, with the head and the eyes following the mouse, so the
delay can be seen without a camera. Relay and receiver are taken from an application that uses Posy.

```sh
npm install
npm start                  # this computer only: open http://localhost:8787/ in two windows
npm run start:network      # also for the other computers in your network
```

Node 22.18 or later. With `start:network` the server prints the address for the other computer; the
firewall may ask whether Node may accept connections. `PORT` sets another port, `?room=<name>` another room.
Two windows on one computer have to be visible side by side: a browser stops drawing a covered one,
and that window then tells the others that it has paused.

**It is an example for your own network.** There are no accounts and nothing is encrypted: whoever reaches
the server and knows a room's name is in it. A service on the internet needs TLS (`wss://`) and has to
bind the `uid` to a login (spec §2.3).

## What is where

| File | What it does | Spec |
|---|---|---|
| `src/wire.ts` | control messages; the checks of a declaration and of a frame; which declaration a frame follows | §1.2, §2 |
| `src/relay.ts` | the relay: members, grants, tiers, rates, limits, forwarding | §1.2, §2 |
| `src/server.ts` | the relay as a program on a WebSocket, which also hands out the page | §1.3 |
| `src/client.ts` | a client: handshake, clock, peers, rate, sending and receiving; runs in a browser and in Node | §2 |
| `src/receive.ts` | from a decoded frame to a whole pose; the playout buffer; the blend across gaps | §3.3, §5.5, §8 |
| `src/performer.ts` | what this computer sends; a tracker would take its place | §2.1, §7 |
| `src/page.ts`, `src/figure-frame.ts` | the page and its robots, which come from `../loopback-demo` | |

To use it in a program of your own, take `wire.ts`, `client.ts`, `receive.ts`, `bones.ts` and `math.ts`:

```js
const client = new PoseClient('ws://127.0.0.1:8787/lobby', { sends: ['bones', 'expressions'] });
// as often as client.rateHz says:
client.send({ bones, expressions }, performance.now());
// for every picture drawn:
for (const peer of client.peers.values()) show(peer.uid, peer.pose(performance.now()));
```

## What it leaves open

- One lane: a WebSocket. There is no WebRTC data channel (§1.1).
- An absent upper arm hangs down also while the body leans, which §3.3 allows.
- A part that goes missing while frames keep coming, such as one arm, goes to its rest at once (§3.3).
  Only the beginning and the end of a whole stream are eased.
- The mouth is not timed by a voice (§8.4): there is none.

## Tests

`npm test` runs the relay with real connections, two clients against each other, and the
repository's vectors: `relay/`, the finger poses and `frames/012`. `npm run check` is the type check.
