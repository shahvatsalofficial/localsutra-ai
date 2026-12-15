# SPDX-License-Identifier: Apache-2.0
# Copyright (c) 2026 Vatsal Shah
# In-repo formula for tag v0.5.0. Not submitted to homebrew-core.
# Install from a tap only after this file is copied there.
class Localsutra < Formula
  desc "Offline-first local AI readiness CLI"
  homepage "https://github.com/shahvatsalofficial/localsutra-ai"
  url "https://github.com/shahvatsalofficial/localsutra-ai/archive/refs/tags/v0.5.0.tar.gz"
  version "0.5.0"
  sha256 "2a7aa719ab32d71367061a94946aa1bd799d94a5119576a44368194931b60377"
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
