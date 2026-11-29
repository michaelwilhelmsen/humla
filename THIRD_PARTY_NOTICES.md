# Third-party notices

Humla is MIT-licensed (see LICENSE). The Windows build also ships code under
these licences.

## Symphonia — MPL-2.0

The Windows audio-capture sidecar decodes imported audio with Symphonia,
licensed under the Mozilla Public License 2.0. Its source code is available at
https://github.com/pdeljanov/Symphonia (version 0.6.1), and the licence at
https://mozilla.org/MPL/2.0/.

## sherpa-onnx — Apache-2.0

The Windows speaker-diarize sidecar links sherpa-onnx
(https://github.com/k2-fsa/sherpa-onnx, version 2.0.2), licensed under the
Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0), together
with the ONNX Runtime it bundles.

## wasapi — MIT

The Windows audio-capture sidecar records through wasapi-rs
(https://github.com/HEnquist/wasapi-rs), licensed under the MIT License.

## Hanken Grotesk — SIL Open Font License 1.1

The PDF export embeds Hanken Grotesk; see src-tauri/fonts/OFL.txt.

The speaker-diarization models are not shipped with Humla. They are downloaded
on first use from the sherpa-onnx releases, under their own licences.
