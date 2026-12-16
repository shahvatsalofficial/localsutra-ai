# SPDX-License-Identifier: Apache-2.0
# Copyright (c) 2026 Vatsal Shah
# In-repo formula for tag v0.6.1. Not submitted to homebrew-core.
# Install from a tap only after this file is copied there.
class Localsutra < Formula
  desc "Offline-first local AI readiness CLI"
  homepage "https://github.com/shahvatsalofficial/localsutra-ai"
  url "https://github.com/shahvatsalofficial/localsutra-ai/archive/refs/tags/v0.6.1.tar.gz"
  version "0.6.1"
  sha256 "97fadca0089f38b261ad86dcfee10f39a3c072ad409928f96f205428ddd3255c"
  license "Apache-2.0"

  depends_on "node"

  def install
    libexec.install "packages"
    (bin/"localsutra").write <<~SH
      #!/bin/sh
      exec node "#{libexec}/packages/cli/index.mjs" "$@"
    SH
  end
end
