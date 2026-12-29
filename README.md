# Branch Swing Online

VR bird game with Gorilla Tag-style arm movement and private-code multiplayer. Runs in the Meta Quest Browser (WebXR). This is a web game, not a Unity project.

## What is in here
    server.js          the multiplayer server (rooms, codes, votes, roles, eliminations)
    public/index.html  the game
    test/              automated tests

## Put it online (needed for the Quest)
The Quest only allows VR on an https:// address, and friends need one server they can all reach.
These steps use Render's free plan. You need a GitHub account and a Render account, so ask a parent or guardian to set them up with you.

1. Unzip this folder.
2. On github.com make a new repository and upload everything in the folder (server.js must be at the top level).
3. On render.com choose New > Web Service and pick that repository.
4. Set: Build Command `npm install`, Start Command `npm start`, Instance Type Free. Deploy.
5. Render gives you an address ending in .onrender.com. Open it in the Quest Browser and press the VR button.
6. Send that same address to your friends.

No passwords or keys go into the game.
The free plan goes to sleep after 15 minutes with nobody connected, and takes about a minute to wake up. Restarting clears all server codes.

## Try it on a computer first
Install Node.js 18 or newer, then in this folder run `npm install` and `npm start`.
Open http://localhost:3000 in two browser windows.

## Playing
1. Go to the computer (the screen button "Go: Computer", or Y in VR, or just walk there). It is left of where you start.
2. Touch the screen with your hand. Create a private server, or Join with a code.
3. Everyone votes. The host presses Start round.

VR buttons: A wings, B roar (monster), X monster, Y travel (lobby only), grip and trigger move fingers, swing your arm as the monster to attack.

| Mode | Rules |
|---|---|
| Shapeshifter | 2 minutes. One secret shapeshifter. Only its monster form can evaporate survivors. |
| Infection | Touched survivors turn into monsters. |
| Survival | The hunter freezes players. Friends touch them to thaw. |
| Hide and Seek | 30 seconds to hide. Found players join the seekers. |
| Classic | Free play until the host ends it. |

Flying uses stamina. It runs out after about 8 seconds and refills on the ground.

## Tests
`npm test` checks the server rules. `node test/e2e.js` plays a round with three browsers (needs `npm i -D playwright` and `npx playwright install chromium`).

## Limits
- Tested with simulated players in desktop browsers on one machine. Not yet tried on a real Quest or over the internet.
- The server decides roles, votes, timers, stamina and eliminations. Movement is decided by each headset, so someone who edits the game could cheat at moving.
- An attack checks distance only, so it can reach through a thin wall.
- There are no accounts. Your username is saved in your browser. The name filter is a simple word list.
- No voice chat.

## Credits
Arm movement is adapted from the GorillaLocomotion package by Another Axiom. 3D drawing by three.js (MIT).
