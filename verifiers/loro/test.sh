#!/bin/sh
set -eu
VIRTUAL_USER_SIGNING_KEY=$(node -e 'console.log(require("node:crypto").generateKeyPairSync("ed25519").privateKey.export({format:"der",type:"pkcs8"}).toString("base64"))')
export VIRTUAL_USER_SIGNING_KEY
pikku scenario run local --features loroFeature
