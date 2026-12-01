import audio from './demo-audio.json';

export const demo = {
  ...audio,
  titleZh: audio.title.split(' / ')[0]!,
  audioUrl: '/audio/daybreak-drive.mp3',
  scoreUrl: '/scores/daybreak-drive.gp',
  sleeveUrl: '/art/daybreak-bass.webp',
  coverUrl: '/art/daybreak-drive.webp',
};
