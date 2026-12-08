import React from 'react';
import { Composition } from 'remotion';
import srNarration from './generated/sr.json';
import advNarration from './generated/adv.json';
import freshNarration from './generated/fresh.json';
import { FRESH_SCENES } from './fresh/scenes';
import { NarratedVideo, totalFrames } from './Video';
import { SR_SCENES } from './sr/scenes';
import { ADV_SCENES } from './adv/scenes';
import { ACCENT } from './lib/theme';
import { FPS, type Narration } from './lib/timing';
import { GalleryImage } from './Gallery';

import { ADV_EXTRA, ADV_LIVES, SR_EXTRA, SR_LIVES } from './config';

const ServiceReceipt: React.FC = () => (
  <NarratedVideo narration={srNarration as Narration} scenes={SR_SCENES} glow={ACCENT.sr.glow} accent={ACCENT.sr.main} brand="Service Receipt" extra={SR_EXTRA} lives={SR_LIVES} />
);
const Advocate: React.FC = () => (
  <NarratedVideo narration={advNarration as Narration} scenes={ADV_SCENES} glow={ACCENT.adv.glow} accent={ACCENT.adv.main} brand="The Advocate" extra={ADV_EXTRA} lives={ADV_LIVES} />
);

const FreshInstall: React.FC = () => (
  <NarratedVideo narration={freshNarration as Narration} scenes={FRESH_SCENES} glow={ACCENT.adv.glow} accent={ACCENT.adv.main} brand="The Advocate" />
);

export const Root: React.FC = () => (
  <>
    <Composition id="ServiceReceipt" component={ServiceReceipt} durationInFrames={totalFrames(srNarration as Narration, SR_EXTRA, SR_LIVES)} fps={FPS} width={1920} height={1080} />
    <Composition id="Advocate" component={Advocate} durationInFrames={totalFrames(advNarration as Narration, ADV_EXTRA, ADV_LIVES)} fps={FPS} width={1920} height={1080} />
    <Composition id="FreshInstall" component={FreshInstall} durationInFrames={totalFrames(freshNarration as Narration)} fps={FPS} width={1920} height={1080} />
    <Composition id="Gallery" component={GalleryImage} durationInFrames={1} fps={FPS} width={1600} height={900} defaultProps={{ i: 0 }} />
  </>
);
