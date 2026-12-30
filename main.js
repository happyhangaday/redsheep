// 2027: The Red Sheep
// 양 무리의 움직임, 운세, 이미지 저장

'use strict';

/* ================================================================
   1. 바꾸기 쉬운 값
   ================================================================ */

const TITLE = 'Pick|one|sheep.';
const NAME = 'by Hanga';
const ASK_TITLE = 'This|one?';               // 양을 한 번 눌렀을 때 제목
const ASK_HINT = '한 번 더 누르면 열려요';    // 양을 한 번 눌렀을 때 오른쪽 위 글씨

const WANDER = 20;                           // 양이 제자리에서 좌우로 걷는 폭
const ERASE_TIME = 2400;                     // 나머지 양이 다 지워지는 시간 (1000 = 1초)

// 저장 이미지의 색
const COLORS = [
  { name: '기본', background: '#fbf8f2', ink: '#d6261c' },
  { name: '레드', background: '#d6261c', ink: '#fbf8f2' },
  { name: '검정', background: '#000000', ink: '#ffffff' },
];

// 저장 이미지의 종류
const PICK = 0;
const WALLPAPER = 1;
const STORY = 2;
const FORMATS = [
  { label: 'Pick', file: 'Pick' },           // 운세 화면 그대로
  { label: 'Wallpaper', file: '배경화면' },
  { label: 'Story', file: '스토리' },
];

/* ================================================================
   2. 그림: 한 장에 여러 동작이 [줄, 칸]으로 들어 있음
   ================================================================ */

// 화면 폭을 항상 360으로 놓고 계산한 뒤, 실제 크기로 늘려서 그림
const WIDTH = 360;
const EDGE = WIDTH * .054;                   // 화면 가장자리 여백
const SHEEP_CELL = 480;                      // 어른 양 한 칸의 크기(px)
const LAMB_CELL = 320;                       // 새끼양 한 칸의 크기(px)
const FOOT = 1090 / 1200;                    // 한 칸 안에서 발이 닿는 높이

const IMAGE_NAMES = ['sheep', 'sheep-red', 'sheep-red-walk', 'lamb', 'lamb-red', 'stamp', 'ink'];
const images = {};
const masks = {};                            // 그림이 있는 자리인지 확인하는 작은 사본

// 동작 = [줄, 칸, 보여줄 시간(ms)]의 묶음
const frames = (row, columns, ms) => columns.map(column => [row, column, ms]);
const reversed = list => list.slice().reverse();

const WALK = frames(0, [0, 1, 2, 3, 4], 170);
const HEAD_DOWN = frames(1, [0, 1], 170);
const GRAZE = frames(2, [0, 1, 2, 3, 4], 200);
const SIT_DOWN = frames(3, [0, 1, 2, 3, 4], 180);
const LOOK = frames(4, [0, 1, 2, 3], 110);
const LOOK_SITTING = frames(5, [0, 1, 2, 3], 110);
const LAMB_WALK = frames(0, [0, 1, 2, 3], 170);

// 새끼양이 공이 되었다가 다시 일어나는 동작
const CURL_UP = [
  [1, 0, 45], [1, 1, 55], [1, 2, 80], [1, 3, 55], [1, 4, 55],
  [1, 5, 55], [1, 6, 55], [1, 7, 55], [1, 8, 70],
];
const STAY_BALL = [[1, 9, 5000]];
const WAKE_UP = [
  [2, 0, 140], [2, 1, 140], [2, 2, 160], [2, 3, 140], [2, 4, 140],
  [1, 6, 110], [1, 5, 110], [1, 4, 110], [1, 3, 110], [1, 2, 170],
];

/* ================================================================
   3. 작은 도구
   ================================================================ */

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const isTouch = matchMedia('(pointer: coarse)').matches;

const random = (min, max) => min + Math.random() * (max - min);
const randomInt = (min, count) => min + Math.floor(Math.random() * count);
const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));
const mix = (a, b, ratio) => a + (b - a) * ratio;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const shuffle = list => list
  .map(item => [Math.random(), item])
  .sort((a, b) => a[0] - b[0])
  .map(pair => pair[1]);

// 천천히 출발해서 천천히 멈추는 걸음
function easeWalk(progress) {
  const start = .14;
  const stop = .22;
  const speed = 1 / (1 - start / 2 - stop / 2);
  if (progress < start) return speed * progress * progress / (2 * start);
  if (progress < 1 - stop) return speed * (progress - start / 2);
  return 1 - speed * (1 - progress) * (1 - progress) / (2 * stop);
}

/* ================================================================
   4. 화면 요소와 상태
   ================================================================ */

const find = selector => document.querySelector(selector);

const stage = find('.stage');
const canvas = find('.flock');
const context = canvas.getContext('2d');
const titleEl = find('.title');
const bylineEl = find('.byline');
const fortuneEl = find('.fortune');
const statusEl = find('.sr-only');

let scale = 1;                               // 실제 화면 폭 / 360
let height = 640;                            // 화면 폭이 360일 때의 높이
let pixelRatio = 1;
let now = 0;

let flock = [];                              // 모든 양 (뒤에 있는 양부터)
let topRow = [];                             // 맨 윗줄의 양
let picked = null;                           // 한 번 누른 양
let hero = null;                             // 두 번 눌러 고른 양
let lastTap = null;

// flock 무리 → erase 지워짐 → walk 걸어옴 → turn 멈춤 → done 운세 / return 다시 나타남
let phase = 'flock';

let timers = [];
const later = (task, ms) => timers.push(setTimeout(task, ms));

/* ================================================================
   5. 양의 동작
   ================================================================ */

// 동작을 차례로 보여주고, 끝나면 next를 실행
function play(sheep, sequence, next) {
  sheep.queue = sequence.slice();
  sheep.next = next;
  nextFrame(sheep);
}

function nextFrame(sheep) {
  if (!sheep.queue.length) {
    const next = sheep.next;
    sheep.next = null;
    if (next) next(sheep);
    return;
  }
  const [row, column, ms] = sheep.queue.shift();
  sheep.row = row;
  sheep.column = column;
  sheep.until = now + ms;
}

// 한 장면에서 멈춤. ms가 있으면 그 시간이 지난 뒤 next를 실행
function hold(sheep, row, column, ms = Infinity, next = null) {
  sheep.queue = [];
  sheep.next = next;
  sheep.row = row;
  sheep.column = column;
  sheep.until = now + ms;
}

function loop(sheep, sequence) {
  play(sheep, sequence, () => loop(sheep, sequence));
}

function rest(sheep, ms = random(700, 3300)) {
  sheep.mode = 'idle';
  hold(sheep, 0, 0);
  sheep.decideAt = now + ms;
}

function sit(sheep) {
  sheep.mode = 'sitting';
  hold(sheep, 3, 4);
  sheep.decideAt = now + random(4000, 10000);
}

function graze(sheep, times) {
  sheep.mode = 'grazing';
  const bite = () => {
    if (times-- > 0) {
      play(sheep, GRAZE, bite);
    } else {
      sheep.mode = 'busy';
      play(sheep, reversed(HEAD_DOWN), () => rest(sheep));
    }
  };
  bite();
}

const lookAway = sheep => play(sheep, reversed(LOOK).slice(1), () => rest(sheep));

// 돌아설 때는 옆모습으로 잠깐 멈췄다가 좌우를 바꿈
function turn(sheep, direction, next) {
  if (sheep.direction === direction) return next();
  hold(sheep, 0, 0, 150, () => {
    sheep.direction = direction;
    hold(sheep, 0, 0, 170, next);
  });
}

function walkTo(sheep, distance, sequence) {
  sheep.mode = 'walking';
  sheep.targetX = sheep.x + sheep.direction * distance;
  loop(sheep, sequence);
}

// 쉬고 난 뒤 다음 행동 고르기
function decide(sheep) {
  if (sheep.isLamb) return decideLamb(sheep);

  // 자리를 지키는 양은 쉬다가 가끔만 정면을 봄
  if (sheep.stays && Math.random() < .5) return rest(sheep, random(2000, 5000));
  const chance = sheep.stays ? .75 : Math.random();

  if (sheep.mode === 'sitting') {
    sheep.mode = 'busy';
    return play(sheep, reversed(SIT_DOWN), () => rest(sheep));
  }

  if (chance < .52) {
    const room = WANDER - (sheep.x - sheep.homeX) * sheep.direction;
    if (room < 6) {
      sheep.mode = 'busy';
      return turn(sheep, -sheep.direction, () => rest(sheep, random(200, 900)));
    }
    return walkTo(sheep, random(Math.min(9, room * .6), room), WALK);
  }

  sheep.mode = 'busy';
  if (chance < .75) {
    play(sheep, HEAD_DOWN, () => graze(sheep, randomInt(2, 4)));
  } else if (chance < .84) {
    play(sheep, LOOK, () => hold(sheep, 4, 3, random(900, 2600), () => lookAway(sheep)));
  } else {
    play(sheep, SIT_DOWN, () => sit(sheep));
  }
}

// 새끼양은 정해진 범위 안에서 왔다 갔다 함
function decideLamb(lamb) {
  const room = lamb.direction > 0 ? lamb.maxX - lamb.x : lamb.x - lamb.minX;
  if (room < 4) {
    lamb.direction *= -1;
    return rest(lamb, random(150, 700));
  }
  const [short, long] = lamb.onBacks ? [24, 80] : [12, 44];
  walkTo(lamb, random(Math.min(room, short), Math.min(room, long)), LAMB_WALK);
}

// 새끼양을 누르면 빨간 공이 되어 통! 튀고, 5초 뒤 다시 일어남
function curlUp(lamb) {
  if (lamb.mode === 'ball') return;
  lamb.mode = 'ball';
  play(lamb, CURL_UP, () => {
    lamb.bounceAt = now;
    play(lamb, STAY_BALL, () => play(lamb, WAKE_UP, () => rest(lamb)));
  });
}

/* ================================================================
   6. 양 배치
   ================================================================ */

const SHEEP_SIZE = 132;
const LAMB_SIZE = SHEEP_SIZE * .7;

function createSheep(values) {
  return {
    homeX: values.x, row: 0, column: 0, queue: [], next: null,
    until: Infinity, decideAt: 0, mode: '', ...values,
  };
}

function createFlock() {
  const adults = placeAdults();

  topRow = adults.filter(sheep => sheep.line === 0 && sheep.x > 150);
  for (const sheep of topRow) {
    sheep.stays = true;
    sheep.direction = -1;
  }

  flock = [
    ...adults,
    placeLambOnBacks(),
    placeLambBehind(adults, height * .68, 200, 300),
    followBackLine(placeLambBehind(adults, height * .927, 60, 160), adults),
  ].sort((a, b) => a.z - b.z);

  flock.forEach(startMoving);
}

// 어른 양: 줄을 맞추되 조금씩 어긋나게
function placeAdults() {
  const gapX = 88;
  const gapY = 56;
  const columns = Math.ceil(420 / gapX) + 1;
  const adults = [];
  let n = 3;
  let line = 0;

  for (let lineY = Math.max(height * .528, 362); lineY - SHEEP_SIZE * .76 < height; lineY += gapY) {
    for (let column = 0; column < columns; column++, n++) {
      const x = column * gapX - 10 + (line % 2) * gapX / 2 + ((n * 37) % 17 - 8);
      const y = lineY + ((n * 53) % 15 - 7);
      adults.push(createSheep({
        x, y, z: y, line,
        size: SHEEP_SIZE + (n * 29) % 14,
        direction: (n * 7 + line) % 3 === 0 ? 1 : -1,
      }));
    }
    line++;
  }
  return adults;
}

// 새끼양 1: 맨 윗줄 양들의 등과 머리를 넘어 다님
function placeLambOnBacks() {
  return createSheep({
    isLamb: true, onBacks: true,
    x: 262, y: backHeight(262), z: Math.min(...topRow.map(sheep => sheep.z)) - 1,
    size: LAMB_SIZE, direction: 1, minX: 212, maxX: 336,
  });
}

function backHeight(x) {
  let top = height * .6;
  for (const sheep of topRow) {
    const fromBack = (x - sheep.x) / sheep.size;
    const fromHead = fromBack - sheep.direction * .217;
    if (Math.abs(fromBack) < .42) {
      top = Math.min(top, sheep.y - sheep.size * (.61 - .75 * fromBack * fromBack));
    }
    if (Math.abs(fromHead) < .17) {
      top = Math.min(top, sheep.y - sheep.size * (.645 - 1.6 * fromHead * fromHead));
    }
  }
  return top + 17;
}

// 새끼양 2, 3: 어른 양 뒤에서 얼굴은 보이고 발은 가려지는 자리를 찾음
function placeLambBehind(adults, footY, fromX, toX) {
  const view = createLambView(adults);
  let best = { score: -9 };

  for (const offset of [0, 4, -4, 8, -8, 12, -12, 16, 20, 24]) {
    const y = footY + offset;
    const depths = new Set(adults
      .filter(sheep => sheep.y - y > 12 && sheep.y - y < 66)
      .map(sheep => sheep.y - 1));

    for (const z of depths) {
      for (let x = fromX; x <= toX; x += 8) {
        const total = [-16, 0, 16].reduce((sum, dx) => sum
          + view.body(x + dx, y, z) + view.face(x + dx, y, z) * .8 - view.feet(x + dx, y, z) * 3, 0);
        const score = total / 3 - Math.abs(offset) * .006;
        if (score > best.score + .01) best = { score, x, y, z };
      }
    }
  }

  const { x, y, z } = best;

  // 앞에 있는 양들의 고개를 새끼양 반대쪽으로 돌림
  const inFront = adults.filter(sheep =>
    sheep.z > z && sheep.z < z + SHEEP_SIZE * .9 && Math.abs(sheep.x - x) < SHEEP_SIZE * 1.2);
  const visibility = () => [-30, -15, 0, 15, 30].reduce((sum, dx) => sum
    + view.body(x + dx, y, z) + view.face(x + dx, y, z) - view.feet(x + dx, y, z) * 3, 0);

  let current = visibility();
  for (let round = 0; round < 2; round++) {
    for (const sheep of inFront) {
      sheep.direction *= -1;
      const turned = visibility();
      if (turned > current + .02) current = turned;
      else sheep.direction *= -1;
    }
  }

  // 잘 보이는 범위 안에서만 돌아다님
  const isClear = at => view.body(at, y, z) > .42 && view.face(at, y, z) > .8 && view.feet(at, y, z) < .03;
  let minX = x;
  let maxX = x;
  while (minX > fromX - 20 && x - minX < 40 && isClear(minX - 4)) minX -= 4;
  while (maxX < toX + 20 && maxX - x < 40 && isClear(maxX + 4)) maxX += 4;

  // 새끼양 둘레의 양은 제자리에 머무름
  for (const sheep of adults) {
    const near = sheep.z > z - SHEEP_SIZE * .45 && sheep.z < z + SHEEP_SIZE * .9
      && sheep.x > minX - SHEEP_SIZE * .8 && sheep.x < maxX + SHEEP_SIZE * .8;
    if (near) sheep.stays = true;
  }

  return createSheep({
    isLamb: true, x, y, z, minX, maxX,
    size: LAMB_SIZE, direction: x > 180 ? -1 : 1,
  });
}

// 새끼양의 몸, 얼굴, 발이 얼마나 보이는지 (0 안 보임 ~ 1 다 보임)
function createLambView(adults) {
  const grid = (from, to, step) => {
    const list = [];
    for (let value = from; value < to; value += step) list.push(value);
    return list;
  };
  const isCovered = (x, y, z, dx, dy) => adults.some(sheep =>
    sheep.z > z && isInside(sheep, x + dx * LAMB_SIZE, y - dy * LAMB_SIZE));
  const visible = (columns, rows) => (x, y, z) => {
    let count = 0;
    for (const dx of columns) {
      for (const dy of rows) if (!isCovered(x, y, z, dx, dy)) count++;
    }
    return count / (columns.length * rows.length);
  };

  const wholeBody = visible(grid(-.26, .27, .065), grid(.16, .62, .065));
  const footLine = grid(-.2, .21, .1);
  return {
    body: (x, y, z) => wholeBody(x, y, z)
      - footLine.filter(dx => !isCovered(x, y, z, dx, .03)).length * .03,
    face: visible([-.27, -.2, .2, .27], [.36, .43, .5]),
    feet: visible(grid(-.26, .27, .065), [.015, .05, .085, .115]),
  };
}

// 맨 아래 새끼양: 앞에 있는 양의 등선을 따라 오르내림
function followBackLine(lamb, adults) {
  const { feet } = createLambView(adults);
  const heights = [];
  for (let x = lamb.minX; x <= lamb.maxX + .1; x += 4) {
    let y = lamb.y + 4;
    for (let offset = -18; offset <= 4; offset += 2) {
      if (feet(x, lamb.y + offset, lamb.z) < .03) {
        y = lamb.y + offset;
        break;
      }
    }
    heights.push(y);
  }
  lamb.path = heights.map((y, i) =>
    (Math.max(heights[i - 1] ?? y, y) + y + Math.max(heights[i + 1] ?? y, y)) / 3);
  lamb.pathX = lamb.minX;
  lamb.y = pathHeight(lamb);
  return lamb;
}

function pathHeight({ x, path, pathX }) {
  const position = clamp((x - pathX) / 4, 0, path.length - 1);
  const i = Math.floor(position);
  return mix(path[i], path[i + 1] ?? path[i], position - i);
}

// 처음부터 저마다 다른 행동을 하고 있도록
function startMoving(sheep) {
  const chance = sheep.stays ? 0 : Math.random();
  if (sheep.isLamb || chance < .5) {
    rest(sheep, random(200, 5000));
  } else if (chance < .7) {
    sit(sheep);
  } else if (chance < .92) {
    graze(sheep, randomInt(2, 5));
  } else {
    sheep.mode = 'busy';
    hold(sheep, 4, 3, random(800, 4000), () => lookAway(sheep));
  }

  if (reducedMotion) {
    if (sheep.mode === 'grazing') hold(sheep, 2, 0);
    sheep.decideAt = sheep.until = Infinity;
  }
}

/* ================================================================
   7. 양 고르기
   ================================================================ */

canvas.addEventListener('click', event => {
  if (phase !== 'flock') return;

  // 거의 같은 자리를 다시 누르면, 그사이 양이 움직였어도 고른 양으로 봄
  const sameSpot = picked && lastTap
    && Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 18 * scale;
  const sheep = sameSpot ? picked : sheepAt(event);
  lastTap = { x: event.clientX, y: event.clientY };

  const isLooking = picked && picked.until === Infinity;

  if (!sheep) {
    if (isLooking) release(picked);
  } else if (sheep.isLamb) {
    if (isLooking) release(picked);
    curlUp(sheep);
  } else if (sheep === picked) {
    if (isLooking) confirm(sheep);
    else sheep.confirmNext = true;           // 돌아보는 중이면 다 돌아본 뒤에
  } else if (!picked || isLooking) {
    select(sheep);
  }
});

function sheepAt(event) {
  const box = canvas.getBoundingClientRect();
  const x = (event.clientX - box.left) / scale;
  const y = (event.clientY - box.top) / scale;
  return flock.findLast(sheep => isInside(sheep, x, y, sheep.row, sheep.column));
}

// 그 자리에 양의 그림이 있는지 (빈 곳은 제외)
function isInside(sheep, x, y, row = 0, column = 0) {
  let u = (x - sheep.x) / sheep.size + .5;
  const v = (y - sheep.y) / sheep.size + FOOT;
  if (sheep.direction > 0) u = 1 - u;
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return false;

  const mask = masks[sheep.isLamb ? 'lamb' : 'sheep'];
  if (!mask) return true;
  const cell = (sheep.isLamb ? LAMB_CELL : SHEEP_CELL) / 8;
  const pixel = Math.floor((row + v) * cell) * mask.width + Math.floor((column + u) * cell);
  return mask.data[pixel * 4 + 3] > 90;
}

// 한 번 누름: 양이 이쪽을 바라봄
function select(sheep) {
  if (picked) release(picked, true);
  picked = sheep;
  sheep.isPicked = true;
  sheep.modeBefore = sheep.mode;
  sheep.mode = 'busy';
  sheep.confirmNext = false;

  const row = sheep.modeBefore === 'sitting' ? 5 : 4;
  const arrive = () => {
    hold(sheep, row, 3);
    sheep.hopAt = now;
    sheep.releaseAt = now + 4000;
    if (sheep.confirmNext) confirm(sheep);
    else askTitle();
  };

  const alreadyLooking = sheep.row === 4 && sheep.column === 3;
  if (alreadyLooking) return arrive();

  const headUp = sheep.row === 1 || sheep.row === 2 ? reversed(HEAD_DOWN) : [];
  play(sheep, [...headUp, ...(row === 5 ? LOOK_SITTING : LOOK)], arrive);
}

// 고르지 않으면 원래대로
function release(sheep, keepTitle = false) {
  if (!keepTitle) resetTitle();
  picked = null;
  sheep.isPicked = false;
  if (sheep.modeBefore === 'sitting') {
    play(sheep, reversed(LOOK_SITTING).slice(1), () => sit(sheep));
  } else {
    lookAway(sheep);
  }
}

// 두 번 누름: 고른 양만 붉어지고, 나머지는 먼 양부터 한 마리씩 지워짐
function confirm(sheep) {
  picked = null;
  hero = sheep;
  phase = 'erase';
  sheep.homeY = sheep.y;
  sheep.isPicked = false;
  sheep.hopAt = 0;
  sheep.isRed = true;
  finishAskTitle();

  const others = flock
    .filter(other => other !== sheep)
    .map(other => [Math.hypot(other.x - sheep.x, other.y - sheep.y) + random(-45, 45), other])
    .sort((a, b) => b[0] - a[0])
    .map(pair => pair[1]);
  const isOnScreen = ({ x, size }) => x > -size * .45 && x < WIDTH + size * .45;
  const onScreen = others.filter(isOnScreen);
  const time = reducedMotion ? 0 : ERASE_TIME;

  for (const other of others) if (!isOnScreen(other)) other.isGone = true;
  onScreen.forEach((other, i) => {         // 처음은 또박또박, 갈수록 빠르게
    later(() => { other.isGone = true; }, time * ((i + 1) / onScreen.length) ** .72);
  });

  sheep.fortune = nextFortune();
  sheep.fontsReady = loadFonts(sheep.fortune);
  eraseTitle(time, sheep.fortune.startsWith('2027'));
  later(() => walkToCorner(sheep), time + 60);
}

const cornerOf = sheep => ({ x: WIDTH - EDGE - sheep.size * .405, y: height - EDGE });

// 고른 양이 오른쪽 아래로 걸어옴
function walkToCorner(sheep) {
  const corner = cornerOf(sheep);

  if (reducedMotion) {
    Object.assign(sheep, corner, { direction: 1 });
    hold(sheep, 0, 0);
    typeFortune(0);
    return arriveAtCorner();
  }

  const isSitting = sheep.row === 5;
  const distance = Math.abs(corner.x - sheep.x);
  const direction = distance > 12 ? Math.sign(corner.x - sheep.x) : 1;
  const standUp = isSitting ? [...reversed(LOOK_SITTING), ...reversed(SIT_DOWN)] : reversed(LOOK);
  const quickly = standUp.map(([row, column]) => [row, column, 80]);

  play(sheep, quickly, () => turn(sheep, direction, () => {
    phase = 'walk';
    hold(sheep, 0, 0);
    const length = Math.hypot(corner.x - sheep.x, (corner.y - sheep.y) * .6);
    sheep.trip = {
      x: sheep.x, y: sheep.y, startAt: now, steps: 0,
      time: clamp(length / 86, 1, 4.4) * 1000,
    };
    typeFortune(sheep.trip.time);
  }));
}

function arriveAtCorner() {
  hasArrived = true;
  phase = 'turn';
  finishFortune();
}

// Pick again: 양들이 한 마리씩 돌아옴
find('.again').onclick = () => {
  if (phase !== 'done') return;
  const sheep = hero;
  reset();
  Object.assign(sheep, { x: sheep.homeX, y: sheep.homeY, isRed: false, isGone: true });
  rest(sheep);
  bringBack(reducedMotion ? 0 : 900, reducedMotion ? 0 : 20);
};

function bringBack(time, extra, delay = 0) {
  const order = shuffle(flock);
  phase = 'return';
  order.forEach((sheep, i) => {
    later(() => { sheep.isGone = false; }, delay + time * (i + 1) / order.length);
  });
  later(() => { phase = 'flock'; }, delay + time + extra);
}

function reset() {
  timers.forEach(clearTimeout);
  timers = [];
  hero = picked = null;
  phase = 'flock';
  stage.classList.remove('done', 'no-year');
  fortuneEl.textContent = statusEl.textContent = '';
  titleEl.classList.remove('erased');
  bylineEl.classList.remove('erased');
  resetTitle();
}

/* ================================================================
   8. 제목
   ================================================================ */

let isAsking = false;
let titleTurn = 0;                           // 제목이 바뀌면 이전 타이핑을 멈추기 위한 번호

// | 로 나눈 글을 줄마다 넣고, 필요하면 마지막 줄에 커서를 붙임
function writeLines(element, text, withCaret = false) {
  const lines = text.split('|').map(line => {
    const span = document.createElement('span');
    span.textContent = line;
    return span;
  });
  if (withCaret) lines.at(-1).className = 'caret';
  element.replaceChildren(...lines);
}

function resetTitle() {
  titleTurn++;
  isAsking = false;
  writeLines(titleEl, TITLE);
  bylineEl.textContent = NAME;
}

// This one?
function askTitle() {
  if (isAsking) return;
  isAsking = true;
  bylineEl.textContent = statusEl.textContent = ASK_HINT;

  const turnNumber = ++titleTurn;
  if (reducedMotion) return writeLines(titleEl, ASK_TITLE);

  let length = 0;
  const typeNext = () => {
    if (turnNumber !== titleTurn) return;
    length++;
    if (ASK_TITLE[length - 1] === '|') length++;
    const isTyping = length < ASK_TITLE.length;
    writeLines(titleEl, ASK_TITLE.slice(0, length), isTyping);
    if (isTyping) later(typeNext, 46);
  };
  typeNext();
}

function finishAskTitle() {
  titleTurn++;
  if (!isAsking) return;
  isAsking = false;
  writeLines(titleEl, ASK_TITLE);
  bylineEl.classList.add('erased');
}

// 제목을 아래 단어부터 지움
function eraseTitle(time, hideYear) {
  const words = [...titleEl.children].reverse();
  const [start, gap] = words.length > 2 ? [.3, .22] : [.34, .34];
  words.forEach((word, i) => later(() => {
    word.classList.add('erased');
    if (i === 0) {
      bylineEl.classList.add('erased');
      stage.classList.toggle('no-year', hideYear);
    }
    if (i === words.length - 1) titleEl.classList.add('erased');
  }, time * (start + i * gap)));
}

/* ================================================================
   9. 잉크 자국: 큰 글씨를 양처럼 판화로 찍은 듯이 그림
   ================================================================ */

const FONT = "'Inter Tight', Pretendard, sans-serif";
const NARROW = .9;                           // 작은 글씨의 장평
const EM = 240;                              // 자국을 만들 때의 글자 크기(px)
const PAD = 32;                              // 글자 둘레의 여백(px)

// baseline: 첫 줄의 글자 밑선, leading: 줄 간격, spacing: 자간 (모두 글자 크기 1 기준)
const TITLE_STYLE = { weight: 600, baseline: .814, leading: .9, spacing: -.05 };
const FORTUNE_STYLE = { weight: 700, baseline: .94, leading: 1.1, spacing: -.02 };

let grain = null;                            // 자국 무늬. 빨강 = 가장자리, 초록 = 잉크가 빠진 곳

function loadGrain() {
  const { width, height: grainHeight } = images.ink;
  const sheet = document.createElement('canvas');
  sheet.width = width;
  sheet.height = grainHeight;
  const pen = sheet.getContext('2d', { willReadFrequently: true });
  pen.drawImage(images.ink, 0, 0);
  try {
    grain = { size: width, data: pen.getImageData(0, 0, width, grainHeight).data };
  } catch {
    // 파일을 더블클릭해서 열면 무늬를 읽지 못함. 이때는 매끈한 글자로 보여줌
  }
}

// 글자를 살짝 뭉갠 뒤 무늬를 섞어, 가장자리는 거칠고 군데군데 잉크가 빠지게 함
function inkText(lines, style, color) {
  const image = document.createElement('canvas');
  const pen = image.getContext('2d', { willReadFrequently: true });
  const font = `${style.weight} ${EM}px ${FONT}`;
  pen.font = font;
  const place = (line, i) => pen.measureText(line.slice(0, i)).width + i * style.spacing * EM;
  image.width = Math.ceil(Math.max(1, ...lines.map(line => place(line, line.length)))) + PAD * 2;
  image.height = Math.ceil(EM * style.leading * lines.length) + PAD * 2;

  pen.font = font;                           // 크기를 바꾸면 설정이 지워져서 다시 넣음
  pen.fillStyle = color;
  lines.forEach((line, row) => [...line].forEach((letter, i) => {
    pen.fillText(letter, PAD + place(line, i), PAD + EM * (style.baseline + row * style.leading));
  }));

  const { width, height: imageHeight } = image;
  const picture = pen.getImageData(0, 0, width, imageHeight);
  const { data } = picture;
  let shape = new Float32Array(width * imageHeight);
  let blurred = new Float32Array(shape.length);
  for (let i = 0; i < shape.length; i++) shape[i] = data[i * 4 + 3];

  for (let pass = 0; pass < 6; pass++) {
    const step = pass % 2 ? width : 1;
    for (let i = width; i < shape.length - width; i++) {
      blurred[i] = (shape[i - step] + shape[i] + shape[i + step]) / 3;
    }
    [shape, blurred] = [blurred, shape];
  }

  pen.fillRect(0, 0, width, imageHeight);
  const solid = pen.getImageData(0, 0, width, imageHeight);
  for (let y = 0, i = 0; y < imageHeight; y++) {
    for (let x = 0; x < width; x++, i++) {
      if (shape[i] < 1) {
        solid.data[i * 4 + 3] = 0;
        continue;
      }
      const g = ((y % grain.size) * grain.size + x % grain.size) * 4;
      const edge = (grain.data[g] - 128) / 400;
      const amount = clamp((shape[i] / 255 + edge - .5) * 5 + .5);
      solid.data[i * 4 + 3] = amount * grain.data[g + 1];
    }
  }
  pen.putImageData(solid, 0, 0);
  return image;
}

// 화면의 큰 글씨: 원래 글자는 투명하게 두고, 같은 자리에 찍은 글자를 보여줌
function stampText(element, style) {
  const stamp = element.nextElementSibling;
  const redraw = () => {
    const lines = [...element.children].map(line =>
      (line.classList.contains('erased') || element.classList.contains('erased') ? '' : line.textContent));
    stamp.style.fontSize = element.style.fontSize;
    if (!lines.some(Boolean)) {
      stamp.width = stamp.height = 0;
      return;
    }
    const image = inkText(lines, style, getComputedStyle(stamp).color);
    stamp.width = image.width;
    stamp.height = image.height;
    stamp.style.width = `${image.width / EM}em`;
    stamp.getContext('2d').drawImage(image, 0, 0);
  };
  new MutationObserver(redraw).observe(element, {
    childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'],
  });
  document.fonts.addEventListener('loadingdone', redraw);
  document.fonts.ready.then(redraw);
  redraw();
}

/* ================================================================
   10. 운세
   ================================================================ */

const LETTER_SPACING = -.02;
const STORAGE_KEY = 'sheep2027';

let hasTyped = false;
let hasArrived = false;

// 27개를 다 볼 때까지 같은 문구가 나오지 않음. 새로고침해도 이어짐
const deck = { list: FORTUNES.join(), order: [], position: 0 };
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
  if (saved?.list === deck.list) Object.assign(deck, saved);
} catch {
  // 저장소를 쓸 수 없는 브라우저에서는 처음부터 시작
}

function nextFortune() {
  while (deck.order.length <= deck.position) {
    const order = shuffle(FORTUNES.map((_, i) => i));
    if (order[0] === deck.order.at(-1)) order.push(order.shift());
    deck.order.push(...order);
  }
  const fortune = FORTUNES[deck.order[deck.position++]];
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(deck));
  } catch {
    // 저장하지 못해도 운세는 그대로 보여줌
  }
  return fortune;
}

const loadFonts = text => Promise.all([
  "700 40px 'Inter Tight'", '700 40px Pretendard', "600 40px 'Inter Tight'",
].map(font => document.fonts.load(font, `${text} The Red Sheep 2027`))).catch(() => {});

// 글자 크기 1일 때 한 줄의 폭
const ruler = document.createElement('canvas').getContext('2d');
function lineWidth(text) {
  ruler.font = `700 100px ${FONT}`;
  return [...text].reduce((sum, letter) =>
    sum + ruler.measureText(letter).width / 100 + LETTER_SPACING, 0) - LETTER_SPACING;
}
const widestLine = lines => Math.max(...lines.map(lineWidth));

// 2줄은 56, 3줄은 56과 화면에 꽉 찬 크기(최대 86)의 가운데
function fortuneSize(lines) {
  const full = 320 / widestLine(lines);
  return Math.min(full, lines.length > 2 ? (56 + Math.min(86, full)) / 2 : 56);
}

// 한글을 실제로 치듯이 ㅇ → 우 → 운 순서로 나눔
function typingSteps(text) {
  const FIRST = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  const steps = [];
  let typed = '';
  for (const letter of text) {
    const code = letter.charCodeAt(0) - 0xAC00;
    const isKorean = code >= 0 && code < 11172;
    if (isKorean) {
      const ending = code % 28;
      steps.push(typed + FIRST[Math.floor(code / 588)]);
      if (ending) steps.push(typed + String.fromCharCode(letter.charCodeAt(0) - ending));
    }
    typed += letter;
    if (letter !== '|' && letter !== ' ') steps.push(typed);
  }
  return steps;
}

// 양이 걷는 동안 타이핑해서, 도착할 즈음 끝남
function typeFortune(walkTime) {
  const sheep = hero;
  const { fortune } = sheep;
  const lines = fortune.split('|');
  const resize = () => {
    if (hero === sheep) fortuneEl.style.fontSize = `${fortuneSize(lines) / 3.6}cqw`;
  };

  hasTyped = hasArrived = false;
  resize();
  sheep.fontsReady.then(resize);

  if (reducedMotion) {
    hasTyped = true;
    return writeLines(fortuneEl, fortune);
  }

  const steps = typingSteps(fortune);
  const gap = clamp(walkTime * .9 / steps.length, 42, 130);
  let time = walkTime * .06;

  writeLines(fortuneEl, '', true);
  steps.forEach((text, i) => {
    time += gap * random(.75, 1.25);
    later(() => {
      writeLines(fortuneEl, text, true);
      if (i < steps.length - 1) return;
      later(() => {
        hasTyped = true;
        writeLines(fortuneEl, fortune);
        finishFortune();
      }, 420);
    }, time);
  });
}

// 글자와 양이 모두 끝나면 버튼이 나타남
function finishFortune() {
  if (!hasTyped || !hasArrived) return;
  phase = 'done';
  statusEl.textContent = hero.fortune.replaceAll('|', ' ');
  later(() => stage.classList.add('done'), reducedMotion ? 0 : 150);
}

/* ================================================================
   11. 저장 이미지 그리기
   ================================================================ */

// 배경화면은 보는 사람의 휴대폰 화면 크기로, PC에서는 1320×2868로 만듦
const wallpaperSize = (() => {
  const short = Math.min(screen.width, screen.height);
  const long = Math.max(screen.width, screen.height);
  const ratio = long / short;
  if (!isTouch || ratio <= 1.7 || ratio >= 2.45) return { width: 1320, height: 2868 };
  const width = Math.round(clamp(short * (devicePixelRatio || 1), 1080, 1440));
  return { width, height: Math.round(width * ratio) };
})();

function drawImage(width, format, { background, ink }) {
  const ratio = format === WALLPAPER ? wallpaperSize.height / wallpaperSize.width : 16 / 9;
  const image = document.createElement('canvas');
  image.width = width;
  image.height = Math.round(width * ratio);

  const unit = width / WIDTH;
  const imageHeight = image.height / unit;
  const pen = image.getContext('2d');
  pen.scale(unit, unit);
  pen.imageSmoothingQuality = 'high';
  pen.fillStyle = background;
  pen.fillRect(0, 0, WIDTH + 1, imageHeight + 1);
  pen.fillStyle = ink;

  const write = (text, x, y, size, weight, narrow = 1) => {
    pen.save();
    pen.translate(x, y);
    pen.scale(narrow, 1);
    pen.font = `${weight} ${size}px ${FONT}`;
    let offset = 0;
    for (const letter of text) {
      pen.fillText(letter, offset, 0);
      offset += pen.measureText(letter).width + size * LETTER_SPACING;
    }
    pen.restore();
  };

  // Pick은 운세 화면 그대로, 나머지는 여백을 넓히고 글자와 양을 7% 작게
  const isPick = format === PICK;
  const margin = isPick ? 19.4 : 27;
  const shrink = isPick ? 1 : .93;
  const lines = hero.fortune.split('|');
  const fitted = isPick
    ? fortuneSize(lines)
    : Math.min(fortuneSize(lines), (WIDTH - margin * 2) / widestLine(lines));
  const fontSize = fitted * shrink;
  const sheepSize = 136 * shrink;

  // 양 발 높이와 글자 시작 높이. 배경화면은 시계와 아래 버튼을 피함
  const footY = [imageHeight - margin, imageHeight * .854, imageHeight * .934][format];
  const textY = [
    54,
    Math.min(imageHeight * .392, footY - sheepSize * .79 - 10 - fontSize * 1.1 * lines.length),
    300 - fontSize * (1.1 * (lines.length - 1) + .84) / 2,
  ][format];

  if (grain) {
    const text = inkText(lines, FORTUNE_STYLE, ink);
    const size = fontSize / EM;
    pen.drawImage(text, margin - 1.4 - PAD * size, textY - PAD * size, text.width * size, text.height * size);
  } else {
    lines.forEach((line, i) => write(line, margin - 1.4, textY + fontSize * (.94 + i * 1.1), fontSize, 700));
  }

  // 작은 글씨. 운세가 2027로 시작하면 2027은 뺌
  const name = 'The Red Sheep';
  const hasYear = hero.fortune.startsWith('2027');
  const label = hasYear ? name : `2027: ${name}`;
  if (format === PICK) {
    write(label, margin, 28.6, 9.9, 600, NARROW);
  } else if (format === WALLPAPER) {
    write(label, margin, footY - 1, 10, 600, NARROW);
  } else if (hasYear) {
    write(name, margin, 72, 10, 600, NARROW);
  } else {
    pen.font = `600 10px ${FONT}`;
    const nameWidth = [...name].reduce((sum, letter) => sum + pen.measureText(letter).width - .2, .2);
    write('2027', margin, 72, 10, 600, NARROW);
    write(name, WIDTH - margin - nameWidth * NARROW, 72, 10, 600, NARROW);
  }

  // 양: 오른쪽을 보게 뒤집어서 찍음
  pen.translate(WIDTH - margin - sheepSize * .405, footY);
  pen.scale(-1, 1);
  pen.drawImage(tintedStamp(ink), -sheepSize / 2, -sheepSize * FOOT, sheepSize, sheepSize);
  return image;
}

// 양 도장을 글자와 같은 색으로 칠함
function tintedStamp(color) {
  const stamp = document.createElement('canvas');
  stamp.width = stamp.height = 960;
  const pen = stamp.getContext('2d');
  pen.drawImage(images.stamp, 0, 0);
  pen.globalCompositeOperation = 'source-in';
  pen.fillStyle = color;
  pen.fillRect(0, 0, 960, 960);
  return stamp;
}

const toFile = image => new Promise((resolve, reject) => {
  image.toBlob(blob => (blob ? resolve(blob) : reject(new Error('이미지를 만들지 못함'))), 'image/png');
});

/* ================================================================
   12. 이미지 저장 화면
   ================================================================ */

const downloadEl = find('.download');
const gridEl = find('.grid');
const messageEl = find('.message');
const saveAllButton = find('.save-all');
const captureEl = find('.capture');

// 안드로이드의 인스타, 카톡 같은 앱 안에서는 이미지 저장이 막혀 있음
const { userAgent } = navigator;
const isAndroid = /Android/i.test(userAgent);
const isBlockedApp = isAndroid
  && /; wv\)|Instagram|Barcelona|FBAN|FBAV|KAKAOTALK|NAVER\(|Line\//i.test(userAgent);

const SAVE_ICON = `
  <svg viewBox="0 0 24 24">
    <path class="arrow" d="M12 3.5v12M7.6 11.2l4.4 4.4 4.4-4.4M4.5 20.5h15"/>
    <path class="check" d="M4.5 12.5l5 5L19.5 7"/>
  </svg>`;

let format = PICK;
let files = [];                              // 미리 만들어 둔 이미지 3장

async function openDownload() {
  if (phase !== 'done') return;
  await hero.fontsReady;

  messageEl.textContent = '';
  saveAllButton.hidden = false;
  forgetFortune();
  gridEl.className = 'grid';
  gridEl.replaceChildren(createTabs(), ...COLORS.map(createCard));

  const width = format === WALLPAPER ? wallpaperSize.width : 1080;
  files = COLORS.map(async color => toFile(drawImage(width, format, color)));
  files.forEach(file => file.catch(() => {}));   // 실패는 저장을 누를 때 처리
  downloadEl.hidden = false;
}

function createTabs() {
  const tabs = document.createElement('div');
  tabs.className = 'tabs';
  FORMATS.forEach(({ label }, i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.setAttribute('aria-pressed', format === i);
    button.onclick = async () => {
      if (format === i) return;
      format = i;
      await openDownload();
      gridEl.querySelectorAll('.tabs button')[i].focus({ preventScroll: true });
    };
    tabs.append(button);
  });
  return tabs;
}

function createCard(color, i) {
  const card = document.createElement('div');
  card.className = 'card';
  card.style.setProperty('--i', i);

  const preview = drawImage(480, format, color);
  const button = document.createElement('button');
  button.type = 'button';
  button.title = '저장';
  button.setAttribute('aria-label', `${color.name} 이미지 저장`);
  button.innerHTML = SAVE_ICON;
  preview.onclick = button.onclick = () => save([i]);

  card.append(preview, button);
  return card;
}

// 아이폰은 공유 창으로, 안드로이드와 PC는 파일로 저장
async function save(indexes, isRetry = false) {
  if (isBlockedApp && !isRetry && openOutside(indexes)) return;

  let blobs;
  try {
    blobs = await Promise.all(indexes.map(i => files[i]));
  } catch {
    return showLarge(indexes);
  }

  const images = indexes.map((i, n) => new File(
    [blobs[n]],
    `2027_붉은양_${FORMATS[format].file}_${COLORS[i].name}.png`,
    { type: 'image/png' },
  ));

  if (isBlockedApp) return showLarge(indexes, blobs);

  if (isTouch && !isAndroid) {
    if (!navigator.canShare?.({ files: images })) return showLarge(indexes, blobs);
    try {
      await navigator.share({ files: images });
    } catch (error) {
      if (error.name !== 'AbortError') showLarge(indexes, blobs);
    }
    return;
  }

  for (const [n, image] of images.entries()) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(image);
    link.download = image.name;
    link.click();
    showCheck(indexes[n]);
    await wait(350);
  }
  messageEl.textContent = `${images.length}장 저장했어요`;
}

function showCheck(i) {
  const card = gridEl.querySelectorAll('.card')[i];
  if (!card) return;
  card.classList.add('saved');
  setTimeout(() => card.classList.remove('saved'), 1800);
}

// 저장할 수 없는 브라우저: 크게 띄워서 길게 누르거나 캡처
function showLarge(indexes, blobs) {
  gridEl.className = 'grid large';
  saveAllButton.hidden = true;
  messageEl.textContent = blobs ? '이미지를 길게 눌러 저장해 주세요' : '이 화면을 캡처해 주세요';
  gridEl.replaceChildren(...indexes.map((i, n) => {
    if (!blobs) return drawImage(720, format, COLORS[i]);
    const image = new Image();
    image.alt = `${COLORS[i].name} 이미지`;
    image.src = URL.createObjectURL(blobs[n]);
    if (isBlockedApp) image.onclick = () => showCapture(image.src, COLORS[i].background);
    return image;
  }));
  if (isBlockedApp) messageEl.textContent = '이미지를 눌러 크게 띄운 뒤 캡처해 주세요';
}

/* ---------- 저장이 막힌 앱: 저장을 누르면 보던 운세 그대로 휴대폰의 기본 브라우저에서 열림 ---------- */

// 주소 끝에 운세 번호와 이미지 종류를 적어 둠. 앱의 메뉴로 열어도 같은 운세가 나옴
function rememberFortune() {
  const number = FORTUNES.indexOf(hero.fortune) + 1;
  history.replaceState(null, '', `#sheep-${number}-${format}`);
}

function forgetFortune() {
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
}

const TRIED_KEY = 'sheep2027-tried';
const tried = {                              // 브라우저가 열리지 않았던 앱인지 기억
  get() { try { return sessionStorage.getItem(TRIED_KEY) === '1'; } catch { return false; } },
  set(value) { try { sessionStorage.setItem(TRIED_KEY, value ? '1' : '0'); } catch { /* 기억하지 못해도 괜찮음 */ } },
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden) tried.set(false);     // 브라우저로 잘 넘어감
});

function openOutside(indexes) {
  if (tried.get()) return false;
  tried.set(true);
  rememberFortune();

  const { href, host, pathname, search, hash } = location;
  // intent 주소에는 #을 한 번만 쓸 수 있어서, 운세 번호는 ?로 바꿔 보냄
  const query = `${search ? `${search}&` : '?'}open=${hash.slice(1)}`;
  location.href = /KAKAOTALK/i.test(userAgent)
    ? `kakaotalk://web/openExternal?url=${encodeURIComponent(href)}`
    : `intent://${host}${pathname}${query}#Intent;scheme=https;action=android.intent.action.VIEW;category=android.intent.category.BROWSABLE;end`;

  // 브라우저가 열리지 않으면 이미지를 크게 보여줌
  setTimeout(() => {
    if (tried.get() && !document.hidden && !downloadEl.hidden) save(indexes, true);
  }, 2500);
  return true;
}

function showCapture(src, background) {
  const image = new Image();
  image.alt = '';
  image.src = src;
  captureEl.replaceChildren(image);
  captureEl.style.background = background;
  captureEl.hidden = false;
}
captureEl.onclick = () => { captureEl.hidden = true; };

// 브라우저에서 열렸을 때: 양을 다시 고르지 않고, 보던 운세의 저장 화면부터 보여줌
function openRemembered() {
  const [, number, kind] = `${location.search}${location.hash}`.match(/sheep-(\d+)-([0-2])/) ?? [];
  const fortune = FORTUNES[number - 1];
  if (!fortune) return false;
  history.replaceState(null, '', location.pathname);

  const sheep = flock.find(({ isLamb }) => !isLamb);
  for (const other of flock) other.isGone = other !== sheep;
  Object.assign(sheep, {
    homeX: sheep.homeX ?? sheep.x, homeY: sheep.y, isRed: true, direction: 1, fortune, fontsReady: loadFonts(fortune),
  }, cornerOf(sheep));
  hold(sheep, 0, 0);
  hero = sheep;
  format = Number(kind);

  titleEl.classList.add('erased');
  bylineEl.classList.add('erased');
  stage.classList.toggle('no-year', fortune.startsWith('2027'));
  const resize = () => {
    if (hero === sheep) fortuneEl.style.fontSize = `${fortuneSize(fortune.split('|')) / 3.6}cqw`;
  };
  resize();
  sheep.fontsReady.then(resize);
  writeLines(fortuneEl, fortune);
  hasTyped = hasArrived = true;
  finishFortune();
  openDownload();
  return true;
}

find('.open-download').onclick = openDownload;
saveAllButton.onclick = () => save([0, 1, 2]);
find('.close').onclick = () => {
  if (gridEl.classList.contains('large')) openDownload();
  else downloadEl.hidden = true;
};

/* ================================================================
   13. 매 순간 움직이고 그리기
   ================================================================ */

function tick(time) {
  const seconds = Math.min(.05, (time - now) / 1000 || 0);
  now = time;
  for (const sheep of flock) move(sheep, seconds);
  draw();
  requestAnimationFrame(tick);
}

function move(sheep, seconds) {
  if (now >= sheep.until) nextFrame(sheep);

  if (sheep === hero) {
    if (phase === 'walk') moveHero(sheep);
    return;
  }

  if (sheep.isPicked) {                      // 4초 동안 다시 누르지 않으면 풀림
    const isLooking = sheep.row > 3 && sheep.column === 3 && sheep.until === Infinity;
    if (isLooking && now > sheep.releaseAt) release(sheep);
    return;
  }

  if (!hero && sheep.path) sheep.y += (pathHeight(sheep) - sheep.y) * Math.min(1, seconds * 5);
  if (!hero && sheep.onBacks) sheep.y += (backHeight(sheep.x) - sheep.y) * Math.min(1, seconds * 6);

  if (sheep.mode === 'walking') {
    sheep.x += sheep.direction * seconds * 15;
    if ((sheep.targetX - sheep.x) * sheep.direction <= 0) rest(sheep);
  } else if ((sheep.mode === 'idle' || sheep.mode === 'sitting') && now > sheep.decideAt) {
    decide(sheep);
  }
}

function moveHero(sheep) {
  const { trip } = sheep;
  const corner = cornerOf(sheep);
  const progress = clamp((now - trip.startAt) / trip.time);
  const eased = easeWalk(progress);
  const x = mix(trip.x, corner.x, eased);
  const y = mix(trip.y, corner.y, eased);

  trip.steps += Math.hypot(x - sheep.x, (y - sheep.y) * .6) / (sheep.size * .5);   // 발이 미끄러지지 않게
  sheep.x = x;
  sheep.y = y;
  if (progress < 1) return;

  phase = 'turn';
  turn(sheep, 1, () => {
    hold(sheep, 0, 0);
    arriveAtCorner();
  });
}

function draw() {
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.setTransform(scale * pixelRatio, 0, 0, scale * pixelRatio, 0, 0);
  for (const sheep of flock) if (!sheep.isGone) drawSheep(sheep);
}

function drawSheep(sheep) {
  const { size } = sheep;
  const { up, squash } = bounce(sheep);
  const { name, row, column, cell } = pictureOf(sheep);

  context.save();
  context.translate(sheep.x, sheep.y - up);
  context.scale((sheep.direction > 0 ? -1 : 1) * (2 - squash), squash);
  context.drawImage(
    images[name],
    column * cell, row * cell, cell, cell,
    -size / 2, -size * FOOT, size, size,
  );
  context.restore();
}

function pictureOf(sheep) {
  const { row, column } = sheep;
  if (sheep === hero && phase === 'walk') {
    const step = Math.floor(sheep.trip.steps * 16) % 16;
    return { name: 'sheep-red-walk', row: Math.floor(step / 8), column: step % 8, cell: SHEEP_CELL };
  }
  if (sheep.isLamb) {
    const isRedBall = sheep.mode === 'ball' && (row === 2 || (row === 1 && column > 4));
    return { name: isRedBall ? 'lamb-red' : 'lamb', row, column, cell: LAMB_CELL };
  }
  return { name: sheep.isRed ? 'sheep-red' : 'sheep', row, column, cell: SHEEP_CELL };
}

// 뛰어오른 높이(up)와 눌린 정도(squash)
function bounce(sheep) {
  let up = 0;
  let squash = 1;
  if (reducedMotion) return { up, squash };

  if (sheep.hopAt) {                         // 골랐을 때 살짝 솟음
    const t = (now - sheep.hopAt) / 1000;
    if (t < .7) {
      up = t < .12 ? 0 : Math.sin(Math.PI * clamp((t - .12) / .36)) * sheep.size * .03;
      squash = 1
        - .035 * Math.sin(Math.PI * clamp(t / .24))
        - .02 * Math.sin(Math.PI * clamp((t - .46) / .24));
    }
  }

  if (sheep.bounceAt) {                      // 공이 통, 통 튐
    const t = (now - sheep.bounceAt) / 1000;
    const jump = (from, to, top) => {
      const k = (t - from) / (to - from);
      return t > from && t < to ? 4 * top * k * (1 - k) : 0;
    };
    const land = (at, amount) => amount * Math.exp(-(((t - at) / .045) ** 2));
    if (t < .9) {
      up = (jump(0, .34, .15) + jump(.34, .54, .04)) * sheep.size;
      squash = 1 - land(.34, .08) - land(.54, .03)
        + (t < .17 ? .025 * Math.sin(Math.PI * t / .17) : 0);
    }
  }
  return { up, squash };
}

/* ================================================================
   14. 시작
   ================================================================ */

// 화면 크기에 맞춤. 높이가 많이 바뀌면 양을 다시 배치
function layout() {
  const width = stage.clientWidth;
  if (!width) return;
  const newHeight = stage.clientHeight / width * WIDTH;

  pixelRatio = Math.min(3, devicePixelRatio || 1);
  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(stage.clientHeight * pixelRatio);
  scale = width / WIDTH;

  const isFirst = !flock.length;
  const needsFlock = isFirst || Math.abs(newHeight - height) > 40;
  height = newHeight;

  if (needsFlock) {
    reset();
    createFlock();
    if (isFirst && openRemembered()) return;
    if (isFirst && !reducedMotion) {         // 처음 열면 한 마리씩 나타남
      for (const sheep of flock) sheep.isGone = true;
      bringBack(1000, 20, 150);
    }
  }
  if (phase === 'done') Object.assign(hero, cornerOf(hero));
}

const loadImage = name => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => {
    images[name] = image;
    resolve();
  };
  image.onerror = reject;
  image.src = `images/${name}.webp`;
});

function createMask(name) {
  const small = document.createElement('canvas');
  small.width = images[name].width / 8;
  small.height = images[name].height / 8;
  const pen = small.getContext('2d', { willReadFrequently: true });
  pen.drawImage(images[name], 0, 0, small.width, small.height);
  try {
    masks[name] = { width: small.width, data: pen.getImageData(0, 0, small.width, small.height).data };
  } catch {
    // 파일을 더블클릭해서 열면 그림을 읽지 못함. 이때는 네모 칸으로 판단
  }
}

Promise.all(IMAGE_NAMES.map(loadImage)).then(() => {
  createMask('sheep');
  createMask('lamb');
  loadGrain();
  if (grain) {
    stage.classList.add('inked');
    stampText(titleEl, TITLE_STYLE);
    stampText(fortuneEl, FORTUNE_STYLE);
  }
  new ResizeObserver(layout).observe(stage);
  requestAnimationFrame(tick);
});
