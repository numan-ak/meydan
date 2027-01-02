# Meydan

![CI](https://github.com/numan-ak/meydan/actions/workflows/ci.yml/badge.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![License](https://img.shields.io/badge/license-MIT-green)

**Twenty-five classic games, a different AI opponent in each, and a console that shows how each one thinks.**

**▶ Play it in your browser: [numanak.com/meydan](https://numanak.com/meydan/)**

Meydan is a neon arcade where every cabinet is a classic game with its own AI opponent. Each AI uses a different idea from the AI textbook: tree search, expectiminimax, Monte Carlo tree search (also over hidden cards), constraint propagation, A*, retrograde endgame databases, information theory, probability densities, opponent modelling, influence maps, utility-based team tactics, reinforcement learning, a genetic algorithm and neuroevolution. Next to every game, an **AI console** shows what the AI is doing right now: the line it is calculating, the moves it is comparing, its win estimate, how many positions it searched, or how its neural network is firing.

Everything runs in the browser, with no server. Heavy searches run in a Web Worker, so the page never freezes. Every game can also be played with friends: online (two players, races or tables for up to four) and, for many, on one device.

> *Meydan* is Turkish for "square" or "arena": the place where people gather to play, and where AIs face each other.

![Meydan arcade](docs/hub.jpg)

> 🇹🇷 **Türkçe özet:** Meydan, yirmi beş klasik oyundan oluşan bir arcade: satranç, tavla, dama, okey, 101, batak, pişti, king, pis yedili, hearts, pasyans, mangala, kelime, amiral battı, tank, futbol ve daha fazlası. Her oyunda farklı bir yapay zekâ tekniği var: alfa-beta minimax, expectiminimax, Monte Carlo ağaç araması, oyun sonu veritabanı, bilgi teorisi, olasılık yoğunluğu, rakip modelleme, etki haritası, pekiştirmeli öğrenme, genetik algoritma ve nöroevrim. Her oyunun yanındaki **Yapay Zekâ Konsolu**, yapay zekânın o an ne hesapladığını gösterir: düşündüğü hamle dizisini, karşılaştırdığı adayları, kazanma tahminini, sinir ağının nasıl çalıştığını. Rakibini yenebilir, iki yapay zekâyı birbirine oynatabilir ya da kuşların uçmayı kendi kendine öğrenmesini izleyebilirsin. Bütün oyunlar arkadaşlarla da oynanır: bir oda kurup kodu ya da bağlantıyı gönderirsin (iki kişilik maçlar, dört kişiye kadar yarışlar ve masalar), birçoğu aynı cihazda da oynanır. Oyun sunucusu yok; her şey tarayıcıda çalışır.

## The twenty-five cabinets

| | Game | AI technique | What the console shows |
|---|---|---|---|
| 01 | **Chess** | Alpha-beta minimax, iterative deepening, quiescence search, a transposition table with incremental hashing, MVV-LVA and killer-move ordering, piece-square tables; it knows repetition and the fifty-move rule | Evaluation bar, principal variation, top five candidate moves with scores, depth, nodes and speed, plus an arrow on the board for the move it is considering |
| 02 | **Backgammon (Tavla)** | Expectiminimax: averages over all 21 possible dice rolls instead of assuming one reply | Win probability, the candidate moves with their expected win rate, pip counts, positions evaluated |
| 03 | **Turkish draughts (Dama)** | Minimax with alpha-beta and a transposition table that keeps searching while captures are pending; it knows the Turkish draw rules | Evaluation, principal variation, candidate moves, depth and nodes |
| 04 | **Connect Four** | Monte Carlo Tree Search (UCT) with no game knowledge, plus an MCTS-Solver that passes proven wins and losses up the tree; the levels differ by number of playouts | Live heat map over the columns: how many simulations each move received, how often it won, and which moves are proven wins or losses |
| 05 | **Sudoku** | Constraint propagation with human rules (naked and hidden singles, pairs and triples, box/line interactions, X-Wing, XY-Wing, Swordfish), easiest first; backtracking search with the fewest-candidates heuristic when the rules run out. It also generates one-solution puzzles and grades them by the hardest rule needed | The next step and why it works, highlighted on the grid; the techniques the puzzle needs; the reasoning log |
| 06 | **Snake** | A* that knows when each body segment will move away, plus a safety check: it only goes for the food if it can still reach its own tail afterwards | The planned path, every cell A* explored, the current strategy (food, follow the tail, flee to open space) |
| 07 | **Tetris** | Searches every rotation and column (and looks one piece ahead, including the hold piece), scoring boards by height, holes, bumpiness and lines. An **evolution lab** evolves those weights with a genetic algorithm on a short well, so the candidates really differ | The target placement on the board, the features and top candidates, the weight vector, a live chart of the GA generations |
| 08 | **Flap** | Neuroevolution: 80 birds, each with a 5-6-1 neural network; the furthest flyers breed and mutate | The best bird's network with live activations, generation stats, best score per generation. You can then race the champion |
| 09 | **Blast** | Bots build a **danger map** (when each cell starts and stops burning, including chain reactions) and search through space and time to escape, dig, collect power-ups, trap and hunt. A bomb is only dropped if an escape route survives a rival's answer. Three bot levels, a kick power-up, a closing arena after 75 s, and **online rooms for up to four players** (guests see their own moves at once through client-side prediction) | The danger map over the arena, each bot's path and intent (fleeing, hunting, digging...) |
| 10 | **Minesweeper** | Human rules first (satisfied number, filled number, subset, shared cells), then a probabilistic constraint solver that splits the border into independent groups, counts every consistent mine layout and weights it by how many ways the remaining mines fit elsewhere | The mine probability of every border cell, the reason behind every certain cell, and the reasoning log |
| 11 | **Mangala** | Iterative-deepening alpha-beta with a transposition table, plus an endgame database of 646,646 positions (≤ 10 stones in the pits) built in the browser by retrograde analysis, so the end is played perfectly | Per-pit move values, search depth and nodes, database hits, and "X wins by N stones with perfect play" once the result is proven |
| 12 | **Okey** (classic or 101) | Opponent modelling: every bot tracks visible tiles and weighs each rival's pick-ups, throws and passes to estimate where every unseen tile is; an exact meld solver scores draws and discards, and it avoids feeding the next player. In 101 the bots plan a 101-point or five-pair opening, lay off on any meld, swap okeys and steer clear of the 101-point penalty throws | Tiles you're waiting for with live chances, the danger of each discard, what each rival seems to collect |
| 13 | **Kelime** (word game, TR/EN) | Information theory: for every guess, the entropy in bits of the colour patterns it would produce over the remaining words; never needs more than six guesses, about 3.2 on average | Words still possible, expected vs actual bits of your guess, the best alternatives, the AI's own route |
| 14 | **Battleship** (Amiral Battı) | Probability density: counts how many legal placements of the remaining ships cover each cell (hunt and target fall out of one count); hard samples whole fleets | Live heat map over your sea with counts, and why it chose each shot |
| 15 | **Air Hockey** | Reinforcement learning: 600 situations × 10 named moves, every-visit Monte Carlo updates after each point; learns from you and from self-play in the worker | Learning curve, exploration rate, value heat map, current intention |
| 16 | **Barricade Run** (Barikat) | Alpha-beta over whole turns (pawn move + wall) scored as a race between both sides' shortest paths (BFS); only walls that cut the opponent's paths are tried | Both players' shortest paths drawn live, candidate turns with scores, search stats |
| 17 | **Batak** | Information Set MCTS: infers voids and caps from play, deals the unseen cards many consistent ways weighted by the bids, runs UCT on each deal; bids by simulated trick expectation | "I expect N tricks" with a histogram, what it knows about each rival, cards played, optional coach |
| 18 | **Tanks** | Danger map (every gun's firing lanes and shells in flight) + influence map, roles (base runner, hunter, flanker), Dijkstra paths that pay to shoot through bricks, line-of-fire checks | Heat maps, each bot's path and firing spot, its current intention |
| 19 | **Football** | Utility-based team tactics with steering behaviours: roles and formation slots that slide with the ball, scored options (shot from an expected-goals model, passes by arrival chance and danger, dribbles, pressing, marking) | Both teams' shape, every player's decision with utility scores, a pass-value heat map, possession and expected goals |
| 20 | **Gold Rush** (Altın Avcısı) | Guards run Dijkstra over the level's movement graph (falls are one-way edges) with personalities; a time-aware planner plays the level itself; every level is proven solvable | Movement graph and guard routes, the solver's plan and the cells guards can reach first |
| 21 | **Pişti** | Card counting and expected value: bots know how many of each rank are still unseen and who may hold one, and weigh the pile, the pişti risk and the partner; hard bots also play out sampled deals | Each candidate card's expected points and the chance a rival takes it, the counting grid by rank |
| 22 | **King** | Information Set Monte Carlo tree search over sampled hands that respect inferred voids; the game choice is made by simulating every penalty game and trump suit against an average hand | The value of each game option or card, each seat's suit lengths and penalty-card chances, the choices left |
| 23 | **Pis Yedili** | Opponent hand modelling plus Monte Carlo rollouts: who drew when tells the bot which cards a rival cannot hold; every move is played out over hundreds of consistent deals | Win chance and penalty margin for each move, the suits each rival likely lacks, the chance of a 7 or a jack |
| 24 | **Hearts** | The same ISMCTS as King, knowing where its passed cards went; passing picks the triple that costs the fewest points when played out | Candidate cards with expected points, where the hearts and the queen probably are, the moon watch |
| 25 | **Pasyans** (Klondike / Spider) | A depth-first solver with a transposition table that sees the face-down cards and proves whether a deal can be won; the fair AI and the hints guess the hidden cards over many samples | The solver's verdict and progress, the moves weighed with vote bars, the cards you can't see |

| Chess: alpha-beta | Backgammon: expectiminimax |
|---|---|
| ![Chess](docs/chess.jpg) | ![Backgammon](docs/tavla.jpg) |

| Connect Four: MCTS | Sudoku: explainable solver |
|---|---|
| ![Connect Four](docs/connect4.jpg) | ![Sudoku](docs/sudoku.jpg) |

| Tetris: genetic algorithm | Flap: neuroevolution |
|---|---|
| ![Tetris](docs/tetris.jpg) | ![Flap](docs/flappy.jpg) |

| Blast: danger map + BFS | Minesweeper: probability solver |
|---|---|
| ![Blast](docs/bomber.jpg) | ![Minesweeper](docs/mines.jpg) |

| Snake: A* | Turkish draughts | Mobile |
|---|---|---|
| ![Snake](docs/snake.jpg) | ![Dama](docs/dama.jpg) | <img src="docs/mobile.jpg" width="220"> |

## Play with friends

Every game can be played with friends. On the arcade page, pick **With friends**, choose *Online* or *On this device*, then a game. Online, the room opens at once: send the five-letter code or the link. Your friend opens the link, or types just the code on the arcade page and Meydan finds the game.

- **Chess, backgammon, Turkish draughts, Connect Four:** two players, online or taking turns on one device. Sides swap in a rematch. The same room panel is also in each game's console.
- **Sudoku, Minesweeper, Snake, Tetris, Flap:** races for up to four players. Everyone gets the same puzzle, board, food, pieces or pipes from one shared seed, plays on their own device, and a live ranking shows who leads: fastest solve (Sudoku, Minesweeper; three mistakes and you're out in a Sudoku race), longest snake in two minutes, most Tetris points in three minutes, most pipes. A 3-2-1 countdown starts each race; hints and AI help are off while racing.
- **Mangala, Battleship, Barricade Run:** two players, online or on one device (Battleship hides each fleet behind a cover screen between turns; online, fleets never leave their devices and a hash checks the revealed fleet at the end). **Air Hockey** and **Football:** two players share one phone (true multi-touch), plus experimental online rooms.
- **Kelime** and **Gold Rush:** races for up to four (fewest guesses then fastest; fastest finish). **Okey**, **Batak**, **Pişti**, **King**, **Pis Yedili** and **Hearts:** tables for up to four with bots in the empty seats (Pişti: 1-on-1 or partners); **Pasyans:** races on the same deal; every screen shows only its own hand, but everything travels through a public relay, so a determined player could read other hands from the traffic. **Tanks:** up to four online, co-op against waves or versus.
- **Blast:** up to four players online; bots take the empty seats and the seat of anyone who drops out. The host's browser runs the game, guests send their inputs, and the host sends about 15 compact snapshots a second (under 1.2 KB each). Players are shown by seat and colour only; there are no typed names.

There is no game server. The browsers exchange moves through a public MQTT broker over a WebSocket (HiveMQ, with EMQX as backup), the same relay used by the online races in [Paket](https://numanak.com/paket/). Every move is numbered, both sides keep the whole game, and a heartbeat runs every four seconds, so a lost message or a reloaded page is repaired by replaying the game from the other side. Nothing but the moves travels; there is no chat and no account. With `?yerel` in the address the same protocol runs between tabs over a BroadcastChannel, which is how it is tested.

![Playing a friend online](docs/online.jpg)

## How well do the AIs play?

Measured with the code in this repository, not estimated:

| | Result |
|---|---|
| Chess move generator | Matches the standard **perft** node counts on five reference positions (start position to depth 4 = 197,281; "Kiwipete" to depth 3 = 97,862; positions 3, 4 and 5), which covers castling, en passant, promotions and pins |
| Chess search | Hard reaches depth 8–9 in three seconds in the middlegame. It finds short mates and wins hanging material, but it is a teaching engine, not Stockfish |
| Sudoku generator | Every generated puzzle is checked to have exactly one solution. Easy and medium puzzles appear in milliseconds, hard ones in about a second. A puzzle the rules cannot finish is graded "fiendish" |
| Minesweeper solver | Wins about **95%** of beginner (9×9), **88%** of intermediate (16×16) and **60%** of expert (24×16) games in simulation. The losses are forced guesses; the solver takes under a millisecond on average |
| Connect Four | The MCTS-Solver never misses a forced win it has seen. Measured: Easy 1–19 against Medium, Medium 0–7 against Hard (5 draws) |
| Snake | In simulation the autopilot no longer crashes; it often fills the whole board, and ends with "stuck in a loop" when no safe path to the food is left |
| Blast | With normal bots every round finishes (about 97 s on average). In mixed games hard bots won 61 of 80 rounds |
| Tetris | With the default weights it clears **~396 lines per 1,000 pieces** (400 is the maximum possible) |
| Flap | Birds typically learn to fly through hundreds of pipes within 10–15 generations, starting from random networks |
| Backgammon | Plays standard openings (for example 3-1 → 8/5 6/5) and hits blots in its home board. Its evaluation is hand-written, so it is a solid club player, not a neural-network bot |

## Architecture

```
src/
  main.ts              hash router: the arcade or a game
  ai.worker.ts         runs AI tasks off the main thread and streams progress
  core/                game shell, AI console widgets, i18n (TR/EN), sound, storage,
                       online.ts (rooms over MQTT), versus.ts (two-player panel), party.ts (up to four players)
  hub/                 the arcade lobby
  games/
    mcts.ts            generic Monte Carlo Tree Search, used by Connect Four
    handlers.ts        the tasks the worker can run
    chess/             engine.ts (0x88 board, legal moves, SAN), ai.ts (search), view.ts
    tavla/  dama/  connect4/  sudoku/  snake/  tetris/  flappy/  bomber/  mines/
tests/                 Vitest suites for every engine and AI
```

- **Engines are pure TypeScript.** Rules and AIs have no DOM code, so the same module runs in the page, in the Web Worker and in the tests.
- **Progress streaming.** Long searches post intermediate results (each completed depth in chess, visit counts in MCTS, every generation in the GA), which is what makes the console "live".
- **Cancellation.** Starting a new game or leaving a cabinet terminates the worker, so a long search never blocks the next one.
- **Synthesized sound, made not to tire.** Every effect and the soundtrack are generated with the Web Audio API at runtime, no audio files. Sports and table games use physically modelled foley: a crowd that swells with attacks, referee whistles, boots on the ball, nets, felt, wood and dice with room acoustics. The effects are one family of soft wood and felt mallets tuned to the music's key, matched by loudness, with gentle attacks and almost nothing above 4 kHz; a limiter keeps stacked sounds from clipping, music ducks under effects, and fast repeats (AI vs AI, Tetris, Blast chains) automatically get quieter. The music, off by default, is a generative piece whose chords follow a weighted random chain and whose pentatonic phrases come back varied, with related lobby, board and arcade moods; it fades in and out and stops when the tab is hidden.
- **No framework, no runtime dependencies.** Plain TypeScript, Canvas and DOM; Vite builds it into static files.

## Phones and the app stores

Meydan is built phone-first. Games meant for one orientation declare it (`orient` in their GameDef): Okey, the card tables, Tanks, Gold Rush, Football and Blast play sideways, Kelime and Air Hockey upright. The shell locks the orientation where the platform allows it (the native app, Android full screen) and otherwise asks the player to turn the phone. Solo games pause when the app goes to the background and count 3-2-1 when it comes back. The arcade opens on six shelves (Okey, Card games, Board games, Puzzles, Arcade, Sports); a shelf opens to its games, and a one-game shelf goes straight to the game. It also has a Settings & About sheet (language, sound, volume, music, haptics, reset records, privacy, credits); Back returns from a game to the arcade, and the Android back button closes sheets first.

The newest games are complete games, not demos: Okey and Batak on a felt-and-wood table with match settings, an optional turn timer and records; a ten-stage Tanks campaign with titan bosses and a night raid; 24 Gold Rush levels in three chapters with three stars each; Football with the Meydan Cup (groups, semi-finals, final, penalty shoot-outs) and slow-motion replays; an Air Hockey career ladder of six AI rivals; a Battleship campaign of six ranks; Kelime statistics with streaks and a shareable picture card.

- **Native apps:** `app/` is a Capacitor 8 wrapper (app id `com.numanak.meydan`). On a Mac: `cd app && ./setup-mac.sh`, then `npm run sync`. `app/native.js` bridges haptics, pause/resume, the Android back button, keep-awake, sharing and the orientation lock; the AI falls back to the page if a WebView refuses the worker.
- **Store material:** listings in Turkish and English, age-rating and privacy answers, review notes and the release checklist are in `store/MAGAZA.md`. Icons and store art are generated by `app/tools/art.py`, screenshots by `app/tools/shots.py`.
- **Privacy policy:** `public/gizlilik.html`; support: `public/kurallar.html`. Meydan has no accounts, no ads and no analytics; online rooms pass through public MQTT relays and nothing is stored.

## Run it

The quickest way is the [online version](https://numanak.com/meydan/). To run it locally you need [Node.js](https://nodejs.org) 20 or newer.

**Windows:** double-click `start.bat`
**macOS / Linux:** `./start.sh`

Or by hand:

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # 380 tests
npm run build      # static site in dist/
```

CI runs type checks, tests and a production build on Windows, macOS and Linux with Node 22 and 24, and every push to `main` is deployed to GitHub Pages.

## Controls

| Game | Keyboard / mouse | Phone / tablet |
|---|---|---|
| Board games | Click a piece, then a highlighted square; chess and dama also work with the arrow keys and Enter, Connect Four with `1`–`7` | Tap |
| Sudoku | Click a cell, type `1`–`9` (`Shift`+digit for a note); `0` or `Backspace` erases, `N` toggles notes, `H` hint, `Ctrl+Z` undo, arrow keys move | Tap a cell, then the number pad |
| Snake | Arrow keys or WASD (quick double turns work), `P` or `Esc` to pause | On-screen pad or swipe |
| Tetris | `←` `→` move, `↑` rotate, `Z` rotate back, `↓` soft drop, `Space` hard drop, `C` hold, `P` pause | On-screen pad; on the board drag to move, tap to rotate, flick down to drop, flick up to hold |
| Flap | `Space` or click | Tap |
| Blast | Arrow keys or WASD to move, `Space` to drop a bomb | Thumb stick (or drag on the arena) and a big bomb button; works with two thumbs at once |
| Minesweeper | Left click to open, right click to flag, click a satisfied number to open its neighbours | Tap to open, long-press or "Flag mode" to flag |
| Football | Arrow keys or WASD to run, `Shift` sprint, `J` pass (hold for a through ball), `I` lob or cross, `K` shoot (tap near the keeper to chip), `L` switch player | Thumb stick (push all the way to sprint) and Pass, Lob, Shoot, Switch buttons; a 60-second Training mode teaches them |

Meydan is an installable web app (PWA): on a phone use "Add to Home Screen", on desktop the install icon in the address bar. After the first visit it also works offline. On touch screens the keyboard games get an on-screen pad automatically. Held sideways, the pad moves to the edges of the screen so the board can use the full height. On iPhone a one-time hint explains *Share → Add to Home Screen*; with music on, Meydan plays like a game app even when the phone is on silent, and with music off its effects follow the silent switch.

The language (Turkish / English), sound effects and music can be switched from the top of the arcade; the sound and music buttons are also on every game screen. Records and win/loss counts are stored in the browser.

## Notes

- Football plays real rules by default (throw-ins, corners, goal kicks, fouls, free kicks with a wall, penalties, yellow cards) or the classic cage with no outs.
- The Tavla rules follow standard backgammon (with *mars* counted as a double win); the doubling cube is not used.
- In Turkish draughts a man is promoted at the end of its move; the game is drawn after 60 moves with no capture and no forward man move, or when a lone king faces a single piece that cannot be taken at once.
- Tanks and Gold Rush are original games in the spirit of the 1985 tank-and-base classic and the 1983 dig-and-climb classic; Barricade Run follows the rules of the 1975 board game "Blockade" by Philip Slater. Okey, 101 Okey, Batak and Mangala follow common Turkish rules (101: 21 tiles, open with 101 points or five pairs, lay off on any meld, −101 for the finisher, lowest total after 5, 7 or 11 hands wins); where tables differ, each game's Rules section says which variant it uses.
- Game names in the arcade are generic; the games are original implementations. The chess pieces are drawn after Colin M. L. Burnett's piece set (released under GFDL, BSD and GPL; used here under its BSD option, see [THIRD_PARTY.md](THIRD_PARTY.md)).

## Author

**Numan AK** · [numanak.com](https://numanak.com) · [GitHub](https://github.com/numan-ak) · [LinkedIn](https://www.linkedin.com/in/numan-ak) · [hello@numanak.com](mailto:hello@numanak.com)

## License

[MIT](LICENSE) © Numan AK
