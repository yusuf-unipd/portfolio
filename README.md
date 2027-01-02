# Portfolio of Youssef Mohamed

**[Open the website](https://yusuf-unipd.github.io/portfolio/)**

Engineering projects from my BSc in Production Engineering, my MSc in Mechatronics and my own time: machine design in SOLIDWORKS, mobile robots, PLC programming, simulation and motion control in MATLAB and C++, AI for inspection and fault detection, lean and production planning, and power electronics.

Ten projects run live in the browser:

- [A PLC in your browser](https://yusuf-unipd.github.io/portfolio/plc.html): a packing station with a program in Structured Text
- [Move a thin sheet](https://yusuf-unipd.github.io/portfolio/sheet.html): a fast axis that stops without shaking
- [Draw a track for a robot](https://yusuf-unipd.github.io/portfolio/line.html): all versions of my line follower, from trial 1 to the final code
- [Set up the workplace](https://yusuf-unipd.github.io/portfolio/workplace.html): ergonomics of a workbench, and an AI that checks your posture
- [Can you beat the AI?](https://yusuf-unipd.github.io/portfolio/inspection.html): find defective circuit boards
- [Walk into the robot cell](https://yusuf-unipd.github.io/portfolio/safety.html): safety distance between robot and people
- [Plan the shift](https://yusuf-unipd.github.io/portfolio/planning.html): ten orders in the best sequence
- [Find the damaged bearing](https://yusuf-unipd.github.io/portfolio/bearing.html): real vibration recordings
- [Paper rewinder](https://yusuf-unipd.github.io/portfolio/rewinder.html): tension control of 3.4 t of paper
- [Driverless vehicle fleet](https://yusuf-unipd.github.io/portfolio/fleet.html): how many vehicles does a warehouse need?

## Files

| File | Use |
|---|---|
| `index.html` | the page |
| `style.css` | colours and layout |
| `plc.html`, `sheet.html`, `workplace.html`, `inspection.html`, `safety.html`, `planning.html`, `bearing.html`, `rewinder.html`, `fleet.html`, `line.html` | the live pages |
| `*-model.js`, `plc-runtime.js`, `plc-machine.js`, `plc-program.js` | the calculations of the live pages |
| `*-page.js`, `simulation.css` | their drawings and controls |
| `smooth.js`, `plc-worker.js` | long calculations in the background, so that the pictures never stop |
| `compare.js` | the line between a photo and its 3D model |
| `more.js` | the buttons under every project: why, how, what I changed, questions |
| `reports` | one PDF for every project, with the same texts |
| `*-data.js` | data for the live pages |
| `pose` | the pose detection by Google (MediaPipe, Apache 2.0) for the camera check |
| `line-follower-final.ino` | the final code of the line follower for the Arduino |
| `images` | photos, pictures, plots and videos (names ending in `-phone` are shown on small screens) |
| `documents` | drawings of the gripper, the adapters, the control box and the knife, strength checks, summary of the quadrotor coursework |
| `Youssef_Mohamed_CV.pdf` | CV |
| `LICENSE.md` | who may use what |

To update the CV, replace the PDF and keep the same file name. GitHub Pages publishes every change to the `main` branch.

## Rights and credits

© Youssef Mohamed. All rights reserved. Please ask me before you reuse texts, pictures, videos or drawings. The details are in [LICENSE.md](LICENSE.md).

The delta robot is the exception: it is licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
Several projects were done in teams, as marked on the page, and their results belong to the whole team.
Vibration recordings, photos of circuit boards, weather and price data come from others. They are listed in [LICENSE.md](LICENSE.md).
