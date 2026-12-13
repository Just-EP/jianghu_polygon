#!/usr/bin/env bash
# 一键发布：构建 → 上传静态站 + API 代码 → 装依赖 → 重启服务
# 用法： bash deploy/deploy.sh          （会提示 pi 密码 / sudo 密码）
set -euo pipefail

HOST="${HOST:-pi@your-server-ip}"
WEB="${WEB:-/opt/jianghu}"
API="${API:-/opt/jianghu-api}"

echo "==> 构建前端"
npm run build

echo "==> 上传静态站点到 ${HOST}:${WEB}"
( cd dist && tar -czf - * ) | ssh "$HOST" "rm -rf ${WEB}/* && cd ${WEB} && tar -xzf -"

echo "==> 上传 API 代码到 ${HOST}:${API}"
( cd server && tar -czf - --exclude=node_modules --exclude=data . ) \
  | ssh "$HOST" "mkdir -p ${API} && cd ${API} && tar -xzf -"

echo "==> 安装依赖并重启 API"
ssh -t "$HOST" "cd ${API} && npm install --omit=dev --no-audit --no-fund && sudo systemctl restart jianghu-api && sudo systemctl reload nginx && systemctl is-active jianghu-api"

echo "==> 完成： http://${HOST#*@}:8787/"
