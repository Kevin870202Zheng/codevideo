# Director rubric (vendored)

This folder contains a condensed rubric for the CodeVideo `Director` reviewer role. It is derived from three MIT-licensed Agent Skills projects. Their licence texts are included verbatim next to this file.

| Source | Used for | Licence |
|---|---|---|
| [win4r/video-director](https://github.com/win4r/video-director) | code-rendered video gates, 9-axis critic rubric, fix cards, revision-scope diffs | MIT — `LICENSE-video-director.txt` |
| [SnazzyGaz/creative-director](https://github.com/SnazzyGaz/creative-director) | critique tiers, rule IDs, provenance/confidence, “original is better” as a valid stop, owner keeps taste | MIT — `LICENSE-creative-director.txt` |
| [thenguyentrong/pro-video-editing](https://github.com/thenguyentrong/pro-video-editing) | QC table with timecode evidence, ten-frame test, role-owned fixes | MIT — `LICENSE-pro-video-editing.txt` |

CodeVideo does **not** copy their prompt files verbatim. The rubric here is rewritten to fit our pipeline: `renderAt(t)` scenes, `spec.json` as the single source of truth, and machine QA before taste review. The connected agent supplies judgment; this product supplies evidence and rules. Taste remains with the human owner.
