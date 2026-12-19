# HEIF decoding in GRRR

This directory contains unmodified files from [libheif-js 1.23.7](https://www.npmjs.com/package/libheif-js/v/1.23.7), packaged by Kiril Vatev. The photo worker loads this copy only when native HEIC/HEIF decoding fails. It passes pixels back to GRRR and makes no conversion service requests.

## License and corresponding source

These libraries are provided without warranty under the GNU Lesser General Public License version 3. See [LICENSE](LICENSE) for the LGPL and GPL terms and [LICENSE-libheif-js](LICENSE-libheif-js) for the package license.

- [libheif 1.23.7](https://github.com/strukturag/libheif/tree/12a259a5882dd99d45ec5fc77e296a3b620d1e2e) by Dirk Farin, struktur AG and contributors.
- [libde265 1.0.15](https://github.com/strukturag/libde265/tree/17bb8d9fcea62db8cdeb0fc7ef8d15dbd19a22e4) by struktur AG, Dirk Farin and openHEVC contributors. [License and notices](https://github.com/strukturag/libde265/blob/v1.0.15/COPYING).
- [Emscripten build and packaging scripts](https://github.com/catdad-experiments/libheif-emscripten/tree/v1.23.7) and [libheif-js packaging source](https://github.com/catdad-experiments/libheif-js/tree/58e826020e6d52021d9351427a4c037cbc554212).

To use a modified build, replace both libheif.js and libheif.wasm in this directory with a compatible pair. Serve the repository root over HTTP. The worker is a separate script, with no application bundling or signing step.

## Reproduce the checked-in package files

Run in a temporary directory.

```sh
npm pack libheif-js@1.23.7 --ignore-scripts
tar xf libheif-js-1.23.7.tgz
sha256sum package/libheif-wasm/libheif.{js,wasm}
```

| File in the package | SHA-256 or destination |
| --- | --- |
| libheif-wasm/libheif.js | ec22b8b60ac056c354d476168e5e27e8f7db92250a0b6f607a96e52ff11db926 |
| libheif-wasm/libheif.wasm | 9bf5bc3831018db9c8a44772afe4bdd4580d958564284178de141985606e3ede |
| libheif-wasm/LICENSE | LICENSE |
| LICENSE | LICENSE-libheif-js |
