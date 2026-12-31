// Furniture and interior tiles from Pixel Office by 2dPig (CC0).
export const scene = {width: 288, height: 184};
const wall = {left: 6, right: 282, ceiling: 21, floor: 63, feet: 65};
const seats = [71, 107, 143].flatMap(y => [47, 124, 201].map(x => ({x, y})));
export const anchors = seats.map(({x, y}) => ({
  desk: [x + 36, y + 15],
  seat: [x + 20, y + 10],
}));

const sprites = {
  sky: [0, 0, 256, 37],
  floor: [3, 68, 73, 24],
  desk: [115, 47, 40, 16],
  coffeeTable: [85, 47, 26, 16],
  coffeeMachine: [159, 91, 7, 11],
  cup: [169, 96, 7, 6],
  window: [59, 96, 26, 21],
  doorway: [98, 120, 17, 31],
  clock: [159, 108, 19, 6],
  plant: [171, 65, 13, 19],
  shelf: [184, 126, 24, 31],
  vending: [159, 123, 24, 34],
  couch: [121, 121, 32, 16],
  bin: [136, 143, 9, 14],
  picture: [239, 94, 11, 8],
};

const atlas = new Image();
atlas.src = "web/company-pixel-office.png";
const monitor = new Image();
monitor.src = "web/company-pixel-monitor-pixor.png";

export function withOfficeArtwork(callback) {
  Promise.all([atlas.decode(), monitor.decode()]).then(() => callback(atlas, monitor)).catch(() => {});
}

function layer(ctx, artwork) {
  ctx.imageSmoothingEnabled = false;
  return (key, x, y) => {
    const [left, top, width, height] = Array.isArray(key) ? key : sprites[key];
    ctx.drawImage(artwork, left, top, width, height, x, y, width, height);
  };
}

export function drawOffice(ctx, artwork) {
  const put = layer(ctx, artwork);
  ctx.fillStyle = "#182136";
  ctx.fillRect(0, 0, scene.width, scene.height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(wall.left, 5, wall.right - wall.left, wall.floor - 5);
  ctx.clip();
  put("sky", wall.left, 5);
  put("sky", wall.left + 256, 5);
  ctx.fillStyle = "#f4f4f4";
  ctx.fillRect(wall.left, wall.ceiling, wall.right - wall.left, wall.floor - wall.ceiling);
  ctx.fillStyle = "#52677e";
  ctx.fillRect(wall.left, wall.ceiling, wall.right - wall.left, 3);
  ctx.fillStyle = "#99aebc";
  for (const y of [31, 41, 51, 61]) ctx.fillRect(wall.left, y, wall.right - wall.left, 1);
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(wall.left, wall.floor, wall.right - wall.left, 113);
  ctx.clip();
  for (let y = wall.floor; y < 176; y += 24) {
    for (let x = wall.left; x < wall.right; x += 73) put("floor", x, y);
  }
  ctx.restore();
  ctx.fillStyle = "#33455d";
  ctx.fillRect(wall.left, 176, wall.right - wall.left, 3);
  ctx.fillRect(wall.left - 2, wall.ceiling, 2, 158);
  ctx.fillRect(wall.right, wall.ceiling, 2, 158);

  const againstWall = (key, x) => put(key, x, wall.feet - sprites[key][3]);
  againstWall("doorway", 135);
  againstWall("vending", 12);
  againstWall("coffeeTable", 38);
  put("coffeeMachine", 41, wall.feet - 24);
  put("cup", 50, wall.feet - 20);
  againstWall("plant", 113);
  againstWall("plant", 160);
  againstWall("couch", 207);
  againstWall("bin", 242);
  againstWall("shelf", 254);
  for (const x of [70, 99, 179]) put("window", x, 39);
  put("clock", 134, 27);
  put("picture", 223, 32);
  seats.forEach(({x, y}, i) => put([6 + (i % 6) * 13, 41, 11, 22], x + 14, y - 14));
}

export function drawDesks(ctx, artwork, computer) {
  const put = layer(ctx, artwork);
  for (const {x, y} of seats) {
    put("desk", x, y);
    // Leave room between the employee and the monitor for the keyboard.
    ctx.drawImage(computer, 0, 192, 48, 48, x + 11, y + 1, 18, 16);
    put("cup", x + 4, y + 1);
  }
}
