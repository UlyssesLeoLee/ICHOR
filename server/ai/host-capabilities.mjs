/**
 * ATS-415 ｜ 只读宿主能力探测（不启动 Docker、不调用 wsl.exe）。
 *
 * 放在 server/ai/isolation/ 内以保持 server/ 自包含：复制整个 server/ 目录
 * 到隔离运行目录时，相对导入不会越出 server/ 边界。
 * 纯只读 fs.existsSync，绝不进入纯内存策略核心 model.mjs。
 */
import fs from 'node:fs';
import { ISOLATION_POLICY_CONTRACT_VERSION } from './isolation/contract.mjs';

const DOCKER_PIPE = '\\\\.\\pipe\\dockerDesktopLinuxEngine';
const DOCKER_CLI = 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe';
const WSL_EXE = 'C:\\Windows\\System32\\wsl.exe';

export function probeHostCapabilities() {
  const dockerPipeReachable = process.platform === 'win32' && fs.existsSync(DOCKER_PIPE);
  const dockerCliPresent = fs.existsSync(DOCKER_CLI);
  const wslExecutablePresent = fs.existsSync(WSL_EXE);
  const diagnostics = [];
  if (!dockerPipeReachable) diagnostics.push('daemonUnavailable');
  diagnostics.push(wslExecutablePresent ? 'wslBlockedByPolicy' : 'wslNotPresent');
  return {
    contract: ISOLATION_POLICY_CONTRACT_VERSION,
    readOnly: true,
    invokedCommands: [],
    local: { available: true, allowed: true },
    isolation: {
      kind: 'docker',
      available: dockerPipeReachable,
      verified: false,
      imagePolicy: dockerPipeReachable ? { nonPrivileged: true, readOnly: true } : null,
      diagnostics,
    },
    host: {
      platform: process.platform,
      dockerPipe: 'npipe:////./pipe/dockerDesktopLinuxEngine',
      dockerPipeReachable,
      dockerCliPresent,
      dockerCliVersionNote: 'Docker CLI 29.9.2（宿主事实，本探针不调用 CLI）',
      wslExecutablePresent,
      wslInvoked: false,
      wslStatus: wslExecutablePresent ? 'wslBlockedByPolicy' : 'wslNotPresent',
    },
  };
}
