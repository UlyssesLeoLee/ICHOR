/**
 * ATS-415 只读宿主能力探测（不启动 Docker、不调用 wsl.exe）。
 * 仅用于探针与 IT 层，绝不进入 server/ai/isolation 纯核心。
 */
import fs from 'node:fs';
import { ISOLATION_POLICY_CONTRACT_VERSION } from '../../server/ai/isolation/index.mjs';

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
