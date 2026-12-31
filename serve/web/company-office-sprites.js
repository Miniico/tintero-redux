import {h} from "./lib.js";

// MetroCity by JIK-A-4 (CC0). Each atlas uses 32 px cells and six frames per direction.
const files = new Map();
function sheet(name) {
  if (!files.has(name)) {
    const picture = new Image();
    picture.src = "web/company-pixel-" + name + ".png";
    files.set(name, {picture, ready: picture.decode()});
  }
  return files.get(name);
}

const appearances = [
  [0, "hair", 6, "outfit-1", 0, "#e9e9e9"],
  [1, "hair-modern", 2, "outfit-4", 0, "#e58700"],
  [3, "hair", 7, "outfit-5", 0, "#d4d4d4"],
  [2, "hair", 1, "suits-modern", 2, "#639bff"],
  [0, "hair", 4, "outfit-3", 0, "#ffecdb"],
  [5, "hair-modern", 1, "suits", 0, "#23294d"],
  [4, "hair", 2, "outfit-6", 0, "#b24737"],
  [2, "hair-modern", 4, "outfit-2", 0, "#a12e7c"],
  [3, "hair", 5, "suits-modern", 4, "#d11496"],
  [1, "hair-modern", 3, "suits-modern", 1, "#639bff"],
];
export const officeSeatOrder = ["alvaro", "lucia", "marcos", "elena", "paco", "hugo", "sofia", "clara", "nuria"];
const skinColors = ["#ffd3aa", "#fcd6c4", "#ffd3aa", "#b67352", "#fcd6c4", "#b67352"];
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const mouseOffsets = [[0, 0], [1, -1], [1, 0], [0, 0], [-1, 1], [0, 0]];
const bodyFrames = [0, 0, 1, 1, 0, 2];

export function meetingAvatar(index, back) {
  const canvas = h("canvas", {class: "meeting-avatar", width: 32, height: 32, "aria-hidden": true});
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  const [body, hairFile, hair, outfitFile, outfit] = appearances[index];
  const layers = [[sheet("characters"), body], [sheet(outfitFile), outfit], [sheet(hairFile), hair]];
  Promise.all(layers.map(([asset]) => asset.ready)).then(() => {
    ctx.imageSmoothingEnabled = false;
    layers.forEach(([asset, row]) => ctx.drawImage(asset.picture, back ? 384 : 0, row * 32, 32, 32, 0, 0, 32, 32));
  }).catch(() => {});
  return canvas;
}

function drawControls(ctx, mode, frame, skin, sleeve) {
  ctx.clearRect(0, 0, 32, 32);
  const pixel = (color, x, y, width = 1, height = 1) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, width, height);
  };

  // The keyboard is on the employee's side of the monitor.
  pixel("#242438", 10, 23, 13, 5);
  pixel("#515a7c", 11, 23, 11);
  for (const column of [11, 13, 15, 17, 19, 21]) {
    pixel("#c7d2ec", column, 24);
    pixel("#9fafd2", column, 25);
  }
  pixel("#e4e9f9", 14, 26, 5);

  pixel("#88525b", 25, 22, 7, 8);
  pixel("#533d54", 25, 22, 7, 7);
  const [offsetX, offsetY] = mode === "mouse" ? mouseOffsets[frame] : mouseOffsets[0];
  const mouseX = 27 + offsetX, mouseY = 24 + offsetY;
  pixel("#252536", mouseX + 1, mouseY + 1, 3, 4);
  pixel("#aebeda", mouseX, mouseY + 1, 3, 3);
  pixel("#e1e9fa", mouseX + 1, mouseY);
  pixel(mode === "mouse" && frame === 2 ? "#fff0aa" : "#52617b", mouseX + 1, mouseY + 1);

  if (mode === "idle") return;
  const leftTap = mode === "type" && (frame === 1 || frame === 4);
  pixel(sleeve, 11, 20, 2, 3);
  pixel(skin, 12, leftTap ? 23 : 22, 3, 2);
  if (mode === "type") {
    const rightTap = frame === 2 || frame === 5;
    pixel(sleeve, 19, 20, 2, 3);
    pixel(skin, 18, rightTap ? 23 : 22, 3, 2);
    if (leftTap || rightTap) pixel("#fff0aa", leftTap ? 14 : 19, 25);
  } else {
    pixel(sleeve, 20, 20, 3, 2);
    pixel(sleeve, 22, 21, 3, 2);
    pixel(skin, 24, 22, 3, 2);
    pixel(skin, mouseX - 1, mouseY - 1, 3, 2);
  }
}

export function officeSprite(index, state, activity) {
  const employee = h("canvas", {class: "office-avatar", width: 32, height: 32,
    dataset: {state, activity: activity || ""}, "aria-hidden": true});
  const controls = h("canvas", {class: "office-controls", width: 32, height: 32, "aria-hidden": true});
  const ctx = employee.getContext("2d"), desk = controls.getContext("2d");
  if (!ctx || !desk) return {employee, controls};
  ctx.imageSmoothingEnabled = false;
  const [bodyRow, hairFile, hairRow, suitFile, suitRow, sleeve] = appearances[index];
  const images = [sheet("characters"), sheet(suitFile), sheet(hairFile)];
  const rows = [bodyRow, suitRow, hairRow];
  const focused = state === "Trabajando";
  const usesMouse = ["reading", "workspace", "checks"].includes(activity);
  let lastPose;
  drawControls(desk, "idle", 0, skinColors[bodyRow], sleeve);

  function draw(time) {
    if (!employee.isConnected) return;
    const elapsed = time + index * 149;
    const mode = !focused ? "idle" : usesMouse || (!activity && elapsed % 4100 >= 2700) ? "mouse" : "type";
    const phase = !focused || motion.matches ? 0 : Math.floor(elapsed / (mode === "mouse" ? 225 : 125)) % 6;
    const pose = mode + phase;
    if (pose !== lastPose) {
      const frame = bodyFrames[phase];
      ctx.clearRect(0, 0, 32, 32);
      images.forEach(({picture}, layer) => ctx.drawImage(picture, frame * 32, rows[layer] * 32, 32, 32, 0, 0, 32, 32));
      drawControls(desk, mode, phase, skinColors[bodyRow], sleeve);
      lastPose = pose;
    }
    if (focused && !motion.matches) requestAnimationFrame(draw);
  }
  Promise.all(images.map(image => image.ready)).then(() => requestAnimationFrame(draw)).catch(() => {});
  return {employee, controls};
}
