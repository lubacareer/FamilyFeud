# Survey Night

A live browser party game inspired by iWin’s *Family Feud Online Party*. Two to ten guests can join a public table or a private room by code. Each guest plays from their own phone or computer.

## Run the game

Install Node.js 22.12 or later, then run:

```sh
npm ci
npm run dev
```

Open <http://localhost:3000>. Create a room, then join it from a second browser or device. For phones on the same Wi-Fi, open the host computer’s LAN address on port 3000. Share a link using that address or give friends the six-character room code. Guests need to reach the same running server.

For a production build, run `npm run build` followed by `npm start`. The Node process serves both the built site and the Socket.IO connection. `PORT` defaults to 3000 and `HOST` to `0.0.0.0`. Use one persistent process for this release. Rooms and scores live in memory and expire on server restart. Refreshing a tab restores its seat within a 90-second grace period.

## At the table

- **Head to Head** gives everyone a private board for the same survey. Reveal answers until the 60-second clock runs out, you fill the board, or you collect three strikes. The room compares scores after each of three rounds worth single, double and triple points. Tied leaders share first place.
- **Family Battle** splits the room into Gold and Blue. Representatives buzz in for control. The winning representative chooses play or pass. Players take 20-second turns. Three strikes give the opposing captain one attempt to steal the bank. A tied match goes to sudden death.
- **The bonus** gives the winning family five fresh prompts. The first player has 30 seconds and the second has 35. They need different answers and 200 points between them. A one-person family plays both passes. The host can start a rematch in the same room.

Use Tab and Enter to navigate, Space on the focused buzzer, or tap controls on a phone. Enter submits a typed answer. Sound can be muted from the header.

The local pack contains **8,355 English survey boards**. The server checks aliases and unambiguous typos and sends each player their revealed answers. [Question sources, license and import instructions](data/README.md)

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

The importer tests use Python 3. The browser tests start their own production server on port 4173 and use separate browser contexts for the players.
