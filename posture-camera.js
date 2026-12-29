/* Camera check: MediaPipe Pose (Google, Apache 2.0) finds the joints, posture-model.js calculates the RULA score.
   Everything runs in this browser. No picture is sent anywhere. */

const $ = (id) => document.getElementById(id);
const canvas = $("shot");
const g = canvas.getContext("2d");
const COLOUR = ["#2e8b57", "#9bb53c", "#d69e2e", "#c0392b"];         // score of a body part, 1 to 4
const LIMBS = [
  [[11, 12], "trunk"], [[11, 23], "trunk"], [[12, 24], "trunk"], [[23, 24], "trunk"],
  [[11, 13], "left"], [[13, 15], "left"], [[12, 14], "right"], [[14, 16], "right"],
  [[23, 25], "leg"], [[25, 27], "leg"], [[24, 26], "leg"], [[26, 28], "leg"],
];
const NEEDED = [11, 12, 23, 24];                                     // shoulders and hips must be visible

let landmarker = null;
let stream = null;
let smooth = null;
let running = false;

const say = (words, bad = false) => {
  $("cameraMessage").textContent = words;
  $("cameraMessage").classList.toggle("bad", bad);
};

async function loadPose() {
  if (landmarker) return landmarker;
  say("Loading the AI (about 20 MB) …");
  const { FilesetResolver, PoseLandmarker } = await import("./pose/vision_bundle.mjs");
  const files = await FilesetResolver.forVisionTasks("pose/wasm");
  landmarker = await PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: "pose/pose_landmarker_lite.task" },
    runningMode: "IMAGE",
    numPoses: 1,
  });
  return landmarker;
}

/* Both arms are measured, so the arm that the camera sees badly must not decide. */
function usable(found) {
  const seen = (index) => (found.landmarks[0][index].visibility ?? 1) > 0.5;
  return { enough: NEEDED.every(seen), right: seen(14) && seen(16), left: seen(13) && seen(15) };
}

function measure(found) {
  const angles = POSTURE.fromCamera(found.worldLandmarks[0]);
  const { right, left } = usable(found);
  if (!right && left) delete angles.right;
  if (!left && right) delete angles.left;
  return angles;
}

function blend(before, now) {                                        // calmer numbers for the moving picture
  if (!before) return now;
  const share = 0.35;
  if (typeof now === "number") return before + share * (now - before);
  return Object.fromEntries(Object.entries(now).map(([key, value]) => [key, blend(before[key], value)]));
}

function draw(source, width, height, found, result, mirrored) {
  canvas.width = 960;
  canvas.height = Math.round((960 * height) / width);
  g.save();
  if (mirrored) {
    g.translate(canvas.width, 0);
    g.scale(-1, 1);
  }
  g.drawImage(source, 0, 0, canvas.width, canvas.height);
  if (found && result) {
    const points = found.landmarks[0];
    const scores = {
      trunk: result.parts.trunk, right: result.parts.upperArm, left: result.parts.upperArm,
    };
    g.lineCap = "round";
    g.lineWidth = 9;
    for (const [[a, b], part] of LIMBS) {
      if ((points[b].visibility ?? 1) < 0.4) continue;
      g.strokeStyle = part === "leg" ? "rgba(255, 255, 255, 0.75)" : COLOUR[Math.min(scores[part], 4) - 1];
      g.beginPath();
      g.moveTo(points[a].x * canvas.width, points[a].y * canvas.height);
      g.lineTo(points[b].x * canvas.width, points[b].y * canvas.height);
      g.stroke();
    }
    const middle = (a, b, axis) => (points[a][axis] + points[b][axis]) / 2;
    g.strokeStyle = COLOUR[Math.min(result.parts.neck, 4) - 1];
    g.beginPath();
    g.moveTo(middle(11, 12, "x") * canvas.width, middle(11, 12, "y") * canvas.height);
    g.lineTo(middle(7, 8, "x") * canvas.width, middle(7, 8, "y") * canvas.height);
    g.stroke();
  }
  g.restore();
}

function show(result, angles) {
  const arm = result ? angles[result.side] : null;
  const degrees = (value) => `${Math.round(value)}°`;
  $("camScore").textContent = result ? result.total : "–";
  $("camTrunk").textContent = result ? `${degrees(Math.abs(angles.trunk))} ${angles.trunk < 0 ? "back" : "forward"}` : "–";
  $("camArm").textContent = result ? `${degrees(Math.abs(arm.raised))} ${arm.raised < 0 ? "back" : "raised"}` : "–";
  $("camNeck").textContent = result ? `${degrees(Math.abs(angles.neck))} ${angles.neck < 0 ? "back" : "forward"}` : "–";
}

function assess(source, width, height, mirrored) {
  const found = landmarker.detect(source);
  if (!found.landmarks.length || !usable(found).enough) {
    draw(source, width, height, null, null, mirrored);
    show(null);
    smooth = null;
    say("I cannot see a person from the head to the hips. Step back a little.", true);
    return null;
  }
  const angles = measure(found);
  smooth = mirrored ? blend(smooth, angles) : angles;
  const result = POSTURE.assess(smooth);
  draw(source, width, height, found, result, mirrored);
  show(result, smooth);
  say(`Score ${result.total}: ${POSTURE.LEVELS[result.level].name}.`, result.total >= 5);
  return { angles: smooth, result };
}

function stop() {
  running = false;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  $("cameraStart").textContent = "Start the camera";
}

async function start() {
  if (running) {
    stop();
    say("The camera is off.");
    return;
  }
  $("cameraStart").disabled = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 } } });
    const video = document.createElement("video");
    video.playsInline = true;
    video.muted = true;
    video.srcObject = stream;
    await video.play();
    await loadPose();
    running = true;
    smooth = null;
    $("cameraStart").textContent = "Stop the camera";
    const next = () => {
      if (!running) return;
      if (video.videoWidth) assess(video, video.videoWidth, video.videoHeight, true);
      setTimeout(() => requestAnimationFrame(next), 60);
    };
    next();
  } catch (problem) {
    stop();
    say(explain(problem), true);
  }
  $("cameraStart").disabled = false;
}

function explain(problem) {
  if (location.protocol === "file:") return "This part only works on the website, not in a file on your computer.";
  if (problem.name === "NotAllowedError") return "The browser may not use the camera. You can allow it in the address bar, or use a photo.";
  if (problem.name === "NotFoundError") return "I did not find a camera. You can use a photo.";
  return "The AI could not be loaded. Please try again.";
}

async function photo(event) {
  const file = event.target.files[0];
  if (!file) return;
  stop();
  try {
    const picture = await createImageBitmap(file);
    await loadPose();
    assess(picture, picture.width, picture.height, false);
  } catch (problem) {
    say(explain(problem), true);
  }
  event.target.value = "";
}

g.fillStyle = "#1b1f22";
g.fillRect(0, 0, canvas.width, canvas.height);
$("cameraStart").addEventListener("click", start);
$("photo").addEventListener("change", photo);
window.POSTURE_CAMERA = { loadPose, assess, measure };
