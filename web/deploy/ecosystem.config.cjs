// pm2 start deploy/ecosystem.config.cjs   (chạy trong thư mục web/)
module.exports = {
  apps: [
    {
      name: 'dich-web',
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3000 -H 127.0.0.1',
      cwd: __dirname + '/..',
      env: { NODE_ENV: 'production', NODE_OPTIONS: '--disable-warning=ExperimentalWarning' },
      max_memory_restart: '1G',
    },
    {
      name: 'dich-worker',
      script: 'worker/index.js',
      cwd: __dirname + '/..',
      node_args: '--disable-warning=ExperimentalWarning',
      env: { NODE_ENV: 'production' },
      // Cho job đang dịch dở thời gian dừng gọn; trang đã xong không bị mất.
      kill_timeout: 30000,
      max_memory_restart: '1G',
    },
  ],
};
