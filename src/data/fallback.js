import sunset from '../assets/afterglow.webp';
import portrait from '../assets/silhouette.webp';
import cypress from '../assets/cypress.webp';
import train from '../assets/transit.webp';
import moon from '../assets/mist.webp';
import flower from '../assets/bloom.webp';
import orbit from '../assets/orbit.webp';
import bunny from '../assets/bunny.webp';
import steel from '../assets/steel.webp';
import smallSunset from '../assets/thumbs/afterglow.webp';
import smallPortrait from '../assets/thumbs/silhouette.webp';
import smallCypress from '../assets/thumbs/cypress.webp';
import smallTrain from '../assets/thumbs/transit.webp';
import smallMoon from '../assets/thumbs/mist.webp';
import smallFlower from '../assets/thumbs/bloom.webp';
import smallOrbit from '../assets/thumbs/orbit.webp';

// 96 level readings per score, measured from music.worker.js output.
// Blend short-window RMS with the enclosing section's peak envelope.
const levels = [
  [39,37,33,80,30,29,95,57,43,83,48,37,71,62,35,63,42,28,66,51,32,68,53,32,67,51,49,60,40,40,59,48,35,59,44,37,54,44,39,57,39,31,53,37,92,50,31,64,41,74,27,36,88,28,49,88,57,57,87,44,44,61,48,36,58,36,35,62,52,39,66,46,77,59,51,73,52,43,62,57,49,53,58,39,34,52,37,30,45,26,36,37,22,39,28,1],
  [41,39,83,24,86,23,79,17,98,38,85,33,80,27,66,27,74,22,67,18,60,18,65,32,62,47,62,58,57,48,57,64,59,53,61,38,54,41,58,55,58,45,57,51,49,34,43,41,43,31,42,32,39,26,41,29,52,53,49,51,43,40,49,37,46,41,48,40,45,26,48,40,43,38,47,41,47,36,43,35,41,35,39,36,37,23,32,24,34,17,29,17,33,16,23,0],
  [48,31,31,31,78,24,59,44,72,30,41,51,65,40,38,29,61,38,40,30,60,35,57,38,56,24,38,34,64,20,34,30,52,79,42,44,39,69,40,32,45,72,42,41,66,68,33,38,38,66,29,15,31,59,32,51,35,46,23,47,42,54,22,34,46,55,84,30,48,58,100,40,53,49,72,32,51,49,58,24,49,54,64,22,46,51,65,22,56,46,55,20,51,38,27,1],
  [29,38,28,34,74,37,43,40,70,35,26,37,55,42,33,41,51,34,75,28,62,41,50,25,66,27,65,22,48,24,37,28,49,93,47,53,49,71,37,30,41,71,45,28,47,73,37,30,31,42,29,25,37,58,35,44,30,55,28,39,27,62,30,52,71,61,97,39,35,50,66,45,50,51,70,35,26,41,65,39,38,43,65,31,92,38,56,30,58,42,51,14,36,26,24,1],
  [40,38,87,31,96,51,77,43,89,29,82,33,77,36,80,21,69,35,60,34,69,23,66,21,67,29,63,28,63,38,72,31,59,24,52,25,66,30,61,26,63,27,52,30,55,23,59,23,49,42,41,39,49,33,48,37,54,40,42,19,51,44,53,37,50,23,42,22,54,33,57,28,57,33,48,34,70,30,50,23,52,28,38,21,44,25,41,25,41,26,36,23,42,25,32,1],
  [42,30,35,48,30,26,34,56,47,38,46,27,66,63,52,46,36,70,32,42,44,36,26,28,62,47,37,40,65,67,58,54,41,28,82,42,49,43,41,26,24,59,56,40,37,47,57,45,39,24,28,63,31,39,32,48,98,28,62,51,44,32,43,60,57,54,43,30,75,54,51,35,35,76,22,58,42,38,29,42,60,45,49,33,51,71,43,47,34,31,60,27,43,21,22,1],
  [38,27,34,34,49,46,74,42,60,40,32,91,63,28,63,50,29,60,71,96,47,62,64,54,51,74,41,56,40,31,97,62,30,63,46,28,57,72,88,49,64,67,57,51,76,44,43,41,30,40,50,21,35,49,31,57,72,71,48,62,71,49,55,82,68,45,48,35,90,70,32,73,47,30,56,72,50,48,67,76,48,58,76,66,48,47,37,84,67,31,78,31,29,47,29,1],
];

// Original local listening samples. No audio bytes are requested by this catalog.
export const demoTracks = [
  ['Afterglow', 'Solis', 'Last Light', sunset, 192],
  ['Slow Motion', 'Mira Vale', 'In Passing', portrait, 165],
  ['南风', '青庭', '山居日记', cypress, 158],
  ['Night Train', 'Echo District', 'Window Seat', train, 184],
  ['月白', '澄屿', '山海之间', moon, 175],
  ['Soft Bloom', 'Mira Vale', 'Flower Study', flower, 143],
  ['Orbit', 'Solis', 'Ellipse', orbit, 163],
].map(([title, artist, album, poster, duration], seed) => ({
  id: 'demo:audio:' + seed, source: 'demo', demo: true, seed,
  streamUrl: 'demo:' + seed, title, artist, album, poster, duration,
  thumb: [smallSunset, smallPortrait, smallCypress, smallTrain, smallMoon, smallFlower, smallOrbit][seed],
  waveform: levels[seed].map(value => value / 100),
  format: 'wav', kind: 'audio', sampleRate: 44100, bitDepth: 16, category: '本地试听',
}));

// A synchronized poem for the first instrumental.
demoTracks[0].lyrics = `[00:00.00]余晖 · Afterglow
[00:06.00]在天色变暗以前
[00:14.00]我们沿着海岸向西
[00:23.50]最后一班渡船
[00:31.20]把影子留在浪里
[00:44.00]我收起潮湿的地图
[00:53.50]让风替我们指路
[01:05.00]远处的灯，一盏一盏
[01:16.00]和星光交换名字
[01:32.00]听，潮水又回来了
[01:45.80]它记得那年夏天
[01:58.00]你在沙上画的圆
[02:12.00]慢慢漫过脚踝的夜
[02:24.00]把城市的声音带走
[02:36.00]我们等最后一线余晖
[02:49.20]沉入海面
[03:02.00]明天再见`;

const license = 'CC BY 3.0 · https://creativecommons.org/licenses/by/3.0/';
export const fallbackItems = [...demoTracks, {
  id: 'demo:bunny', source: 'stream', kind: 'video', format: 'hls',
  title: 'Big Buck Bunny', subtitle: 'Blender Foundation · 2008', poster: bunny,
  posterCredit: 'Big Buck Bunny © 2008 Blender Foundation / www.bigbuckbunny.org · ' + license,
  streamUrl: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8', duration: 634.584,
}, {
  id: 'demo:steel', source: 'stream', kind: 'video', format: 'hls',
  title: 'Tears of Steel', subtitle: 'Blender Foundation · 2012', poster: steel,
  posterCredit: 'Tears of Steel © 2012 Blender Foundation / mango.blender.org · ' + license,
  streamUrl: 'https://test-streams.mux.dev/tos_ismc/main.m3u8', duration: 734.169,
}];
