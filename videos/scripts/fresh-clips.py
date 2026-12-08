# Builds one screen-recording clip per scene of the FreshInstall video from the raw fresh-site recording
# (.fresh-site-recording/fresh-site-install-raw.mp4, gitignored). Each part keeps one Jira theme: the recording
# flips between dark and light, so frames of the other theme are dropped and the previous frame is held.
# Each scene's clip is sped up so it lasts exactly as long as the scene's narration (src/lib/timing.ts rules).
# Usage: python3 scripts/fresh-clips.py <luma.json>   (luma.json: mean luma per frame, 64x36 gray, from the raw file)
import json, math, subprocess, sys, os
RAW = os.path.abspath('../.fresh-site-recording/fresh-site-install-raw.mp4')
luma = json.load(open(sys.argv[1]))
LEAD, GAP, TAIL, FPS = 10, 9, 26, 30
nar = json.load(open('src/generated/fresh.json'))
frames_of = {s['id']: LEAD + sum(math.ceil(l['seconds'] * FPS) for l in s['lines']) + GAP * (len(s['lines']) - 1) + TAIL for s in nar['scenes']}
# (from s, to s, theme L|D|M, relative speed). Times are seconds in the raw recording.
PARTS = {
  # ends on the green-checked site name (the onboarding survey and a white page load follow)
  'site':     [(51.5, 57, 'L', 1), (57, 66.05, 'L', 4)],
  'install':  [(546.5, 558.2, 'L', 1), (558.2, 604, 'L', 6), (944, 952, 'L', 1)],
  # preflight table (dark, whole height fitted so the engine self-test row is in frame), then setup until just before step 2's 409 retry
  'setup':    [(1065, 1072.9, 'D', 0.55, 'fit'), (1073.1, 1094.6, 'L', 1.2)],
  # the failed run stays up through the whole first line; the 3.6.0 rerun is quick; then the finished state
  'bug':      [(1098.5, 1106.5, 'L', 0.37), (1140.2, 1205.4, 'L', 4.85), (1216.3, 1225.4, 'L', 0.8)],
  'clm1':     [(1233, 1247.5, 'M', 1.03), (1250, 1262.6, 'D', 0.61), (1262.0, 1267.6, 'L', 0.42), (1268, 1281.5, 'L', 0.58), (1281.5, 1292, 'L', 0.91), (1292, 1335.4, 'L', 2.4), (1336.8, 1345.5, 'D', 1.5)],
  # dark 75/100 (continues clm1's dark Settled page), the rebuttals fast, "A decline would be allowed" before line 2, then the decline
  'clm2':     [(1360.6, 1367.6, 'D', 2.2), (1368.0, 1411.9, 'L', 10.2), (1411.9, 1431, 'L', 1.73)],
  'outcomes': [(1438.5, 1445.3, 'L', 0.74), (1445.3, 1449.3, 'L', 0.7), (1449.3, 1463.6, 'L', 6), (1463.6, 1474.9, 'L', 3.4)],
}
out_dir = 'public/rec/fresh'

def blips(path):
  """Frames that differ clearly from both neighbours while the neighbours match: a theme half-switch, not content."""
  W, H = 128, 72
  raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', f'scale={W}:{H},format=gray', '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout
  N = W * H
  fr = [raw[i:i + N] for i in range(0, len(raw) - N + 1, N)]
  d = lambda a, b: sum(abs(x - y) for x, y in zip(a, b)) / N
  bad = set()
  for t in range(1, len(fr) - 2):
    for k in (1, 2):
      a, b, back = d(fr[t - 1], fr[t]), d(fr[t], fr[t + k]), d(fr[t - 1], fr[t + k])
      if a > 2.0 and b > 2.0 and back < min(a, b) * 0.35:
        bad.update(range(t, t + k)); break
  return sorted(bad)

def tile_blips(path):
  """Frames where a small area flips theme (a tile jumps by more than 90 levels of brightness) and comes back within a
  second, for example Jira's '14 days left' pill or the status button drawn in the other theme. Menus and toasts open in
  the same theme as the page, so they never swing a tile from dark to light and are kept."""
  W, H, T = 128, 72, 8
  raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', f'scale={W}:{H},format=gray', '-f', 'rawvideo', '-'], capture_output=True, check=True).stdout
  N = W * H
  fr = [raw[i:i + N] for i in range(0, len(raw) - N + 1, N)]
  tiles = []
  for b in fr:
    row = []
    for ty in range(H // T):
      for tx in range(W // T):
        row.append(sum(sum(b[(ty * T + y) * W + tx * T:(ty * T + y) * W + tx * T + T]) for y in range(T)) / (T * T))
    tiles.append(row)
  bad = set()
  for j in range(len(tiles[0]) if tiles else 0):
    t = 1
    while t < len(tiles) - 1:
      ref = tiles[t - 1][j]
      cur = tiles[t][j]
      # a theme swap crosses from dark to light (or back); a dialog opening over a dimmed page does not
      if abs(cur - ref) > 90 and min(cur, ref) < 90 and max(cur, ref) > 170:
        for k in range(1, 31):
          if t + k >= len(tiles): break
          if abs(tiles[t + k][j] - ref) < 25:
            if all(abs(tiles[u][j] - ref) > 60 for u in range(t, t + k)):
              bad.update(range(t, t + k))
            break
        t += 1
      else:
        t += 1
  return bad

# Clip frames held over by hand: Jira repainting part of the page mid-click (a dark sidebar row and faded tabs for
# a few frames) that the automatic checks miss because most of the frame does not change.
MANUAL = {'outcomes': [298, 299, 300, 301, 302]}

def deflicker(path, target, manual=()):
  """Replaces blip frames with the previous good frame (drop, then hold), until none are left."""
  for k in range(4):
    bad = sorted(set(blips(path)) | tile_blips(path) | (set(manual) if k == 0 else set()))
    if not bad: return
    print(f'  {path}: holding over {len(bad)} blip frame(s)', bad[:12])
    expr = '*'.join(f'not(eq(n,{b}))' for b in bad)
    tmp = path + '.tmp.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path, '-vf', f"select='{expr}',fps=30,tpad=stop_mode=clone:stop_duration=2,trim=end_frame={target}", '-an', '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', tmp], check=True)
    os.replace(tmp, path)
report = {}
for scene, parts in PARTS.items():
  target = frames_of[scene]
  s = sum((p[1] - p[0]) / p[3] for p in parts) / (target / FPS)
  files = []
  for i, part in enumerate(parts):
    a, b, th, m = part[:4]
    y = part[4] if len(part) > 4 else 0
    frame_vf = 'scale=1838:1080,pad=1920:1080:41:0:color=0x1D2125' if y == 'fit' else f'crop=1920:1080:0:{y}'
    f0, f1 = round(a * FPS), round(b * FPS)
    light = [luma[f] > 110 for f in range(f0, f1)]
    if th == 'M': th = 'L' if sum(light) * 2 >= len(light) else 'D'
    keep = [(x if th == 'L' else not x) and luma[f0 + k] <= 252 for k, x in enumerate(light)]
    runs, st = [], None
    for k, v in enumerate(keep + [False]):
      if v and st is None: st = k
      if not v and st is not None: runs.append((st, k - 1)); st = None
    expr = '+'.join(f'between(n,{x},{y})' for x, y in runs)
    rate = s * m
    out = f'/tmp/fresh-{scene}-{i}.mp4'
    vf = f"select='{expr}',fps=30,setpts=(PTS-STARTPTS)/{rate:.4f},fps=30,{frame_vf}"
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-ss', f'{a}', '-to', f'{b}', '-i', RAW, '-vf', vf, '-an', '-c:v', 'libx264', '-crf', '16', '-preset', 'fast', '-pix_fmt', 'yuv420p', out], check=True)
    files.append(out)
    report.setdefault(scene, []).append({'from': a, 'to': b, 'theme': th, 'rate': round(rate, 2), 'dropped': len(keep) - sum(keep)})
  lst = f'/tmp/fresh-{scene}.txt'
  open(lst, 'w').write(''.join(f"file '{f}'\n" for f in files))
  out = f'{out_dir}/{scene}.mp4'
  subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', lst, '-vf', f'tpad=stop_mode=clone:stop_duration=5,trim=end_frame={target}', '-an', '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out], check=True)
  deflicker(out, target, MANUAL.get(scene, ()))
  n = int(subprocess.run(['ffprobe', '-v', 'error', '-count_frames', '-select_streams', 'v', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', out], capture_output=True, text=True).stdout.strip())
  print(f'{scene}: target {target} frames, clip {n}, base speed {s:.2f}x', report[scene])
json.dump({'frames': frames_of, 'parts': report}, open(f'{out_dir}/clips.json', 'w'), indent=1)
