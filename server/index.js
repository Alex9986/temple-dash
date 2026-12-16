import { DEFAULT_PORT, startLanServer } from './lan-server.js';

let gameServer;

try {
  gameServer = await startLanServer();
} catch (error) {
  if (error?.code === 'EADDRINUSE') {
    console.error(
      `端口 ${process.env.PORT || DEFAULT_PORT} 已被占用。换一个端口再启动，例如：\n` +
        '  PowerShell: $env:PORT=3001; npm run serve:lan',
    );
  } else {
    console.error('古庙狂奔联机服务器启动失败：', error);
  }
  process.exit(1);
}

const roundSeconds = Math.round(gameServer.roundMs / 1000);
console.log('');
console.log('  古庙狂奔 · 局域网并肩跑');
console.log('  ------------------------------------------');
console.log(`  房主打开：  http://localhost:${gameServer.port}/`);
for (const url of gameServer.lanUrls) console.log(`  同事加入：  ${url}/`);
console.log('');
console.log(`  每局 ${roundSeconds} 秒 · 2–8 人 · 电脑键盘`);
console.log('  房主点击“局域网并肩跑”创建房间，再把邀请链接发给同一 WiFi 下的同事。');
console.log('  如果同事打不开，请确认 Windows 防火墙允许 Node.js 访问“专用网络”。');
console.log('  按 Ctrl+C 停止服务器。');
console.log('');

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await gameServer.close();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
