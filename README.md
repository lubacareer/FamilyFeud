# Survey Night

A live browser party game inspired by iWin’s *Family Feud Online Party*. Play either mode solo against the computer, or have two to ten guests join a room from their own phones or computers.

## Run the game

Install Node.js 22.12 or later, then run:

```sh
npm ci
npm run dev
```

Open <http://localhost:3000>. Choose **Play against computer**, select **Head to Head** or **Family Battle**, and click **Start solo game**. The private match starts immediately with the computer as your opponent.

For multiplayer, choose **Create a room**. Friends on the same Wi-Fi can use the host computer’s LAN address on port 3000. Share the invite link or give them the room code. Public rooms use six-character codes and private rooms use ten-character codes. Guests need to reach the same running server.

For production, run `npm run build` followed by `npm start`. The Node process serves both the built site and Socket.IO on `127.0.0.1:3000` by default. Place a TLS reverse proxy in front of it for public access and forward both HTTP and WebSocket connections. Development listens on `0.0.0.0` by default for LAN play. Set `HOST` and `PORT` to override the listener.

Behind a TLS proxy, set `PUBLIC_ORIGIN` to the exact public URL, for example `https://game.example.com`. Set `TRUSTED_PROXY_IPS` to the comma-separated IP addresses of the proxies that connect directly to Node, for example `127.0.0.1,::1`. Configure each proxy to replace `X-Forwarded-For` with the client IP it observed or append that IP as the last entry. The server uses that address for creation and join limits. Direct LAN play uses the request origin and peer address by default.

Use one persistent server process for this release. Rooms and scores live in memory and expire on server restart. A disconnected player has 90 seconds to reclaim their seat and score. If a second tab opens with the same seat, it can start as a new player or recover the original seat when the first tab disconnects.

## At the table

- **Head to Head** gives everyone a private board for the same survey. Reveal answers until the 60-second clock runs out, you fill the board, or you collect three strikes. The room compares scores after each of three rounds worth single, double and triple points. Tied leaders share first place.
- **Family Battle** splits the room into Gold and Blue. Representatives buzz in for control. The winning representative chooses play or pass. Players take 20-second turns. Three strikes give the opposing captain one attempt to steal the bank. A tied match goes to sudden death.
- **The bonus** gives the winning family five fresh prompts. The first player has 30 seconds and the second has 35. They need different answers and 200 points between them. A one-person family plays both passes. The host can start a rematch in the same room.

In solo Head to Head, you and the computer fill separate boards for the same survey. In solo Family Battle, each side captains one family. The computer buzzes, guesses, and takes its own turns. Choose **Play again** from the results for a rematch.

Use Tab and Enter to navigate, Space on the focused buzzer, or tap controls on a phone. Enter submits a typed answer. Sound can be muted from the header.

The local pack contains **8,347 English survey boards**. The server checks aliases and unambiguous typos and sends each player their revealed answers. [Question sources, license and import instructions](data/README.md)

## Verification

```sh
npm run test:data
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium --only-shell
npm run test:e2e
```

The importer tests run through the `python` command. Check that `python --version` reports Python 3 before running `npm run test:data`. If your system provides only `python3`, run `python3 -m unittest discover -s scripts -p 'test_*.py'` directly. The browser tests start their own production server on port 4173 and use separate browser contexts for the players.
