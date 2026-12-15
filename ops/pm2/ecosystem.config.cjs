/**
 * PM2 ecosystem configuration (S5.1 / T5.1.3).
 * Single fork instance per docs/14-deployment.md §4 (scale to cluster only after S4.9 Redis/S3 cutover).
 */
module.exports = {
  apps: [
    {
      name: 'kconnect-api',
      cwd: '/opt/kconnect/current/apps/api',
      script: 'dist/main.js',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      max_memory_restart: '1G',
      kill_timeout: 15000,
      listen_timeout: 10000,
      merge_logs: true,
      out_file: '/var/log/kconnect/api-out.log',
      error_file: '/var/log/kconnect/api-error.log',
      env_file: '/opt/kconnect/shared/api.env',
      env: {
        NODE_ENV: 'production',
      },
    },
    {
      name: 'kconnect-dashboard',
      cwd: '/opt/kconnect/current/apps/dashboard',
      script: '../../node_modules/next/dist/bin/next',
      args: 'start -p 3000 -H 127.0.0.1',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      max_memory_restart: '1G',
      kill_timeout: 15000,
      merge_logs: true,
      out_file: '/var/log/kconnect/dashboard-out.log',
      error_file: '/var/log/kconnect/dashboard-error.log',
      env_file: '/opt/kconnect/shared/dashboard.env',
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
