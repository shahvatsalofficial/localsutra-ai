#!/bin/sh
docker run --rm --gpus all --network host --privileged -p 8080:8080 vllm/vllm-openai