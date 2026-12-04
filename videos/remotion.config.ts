import { Config } from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setJpegQuality(92);
Config.setConcurrency(4);
// The bundled headless shell hangs before the root component loads on this machine (macOS 26); full Chrome for
// Testing works.
Config.setChromeMode('chrome-for-testing');
