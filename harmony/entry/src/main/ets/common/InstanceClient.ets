import { http } from '@kit.NetworkKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { normalizeServerUrl } from './ConnectionParser';

/**
 * GET /api/v1/instance public response. Both camelCase fields emitted by the
 * current Go server and their snake_case aliases are accepted defensively.
 */
export interface InstanceInfo {
  name?: string;
  description?: string;
  logo?: string;
  url?: string;
  version?: string;
  registration?: string;
  registration_mode?: string;
  inviteRequired?: boolean;
  invite_required?: boolean;
  minClientVersion?: string;
  min_client_version?: string;
  features?: Array<string>;
  announcement?: string;
}

export interface InstanceProbe {
  serverUrl: string;
  instance: InstanceInfo;
}

export interface ProbeOutcome {
  ok: boolean;
  data: InstanceProbe | null;
  message: string;
}

function failure(message: string): ProbeOutcome {
  return { ok: false, data: null, message: message };
}

/**
 * Probes a Hearth server before the shell navigates to it. The response is
 * validated as JSON with a usable instance name.
 */
export async function probeInstance(rawUrl: string): Promise<ProbeOutcome> {
  const serverUrl = normalizeServerUrl(rawUrl);
  if (serverUrl.length === 0) {
    return failure('请输入有效的服务器地址，例如 https://hearth.example.com。');
  }

  const httpRequest = http.createHttp();
  try {
    const headers: Record<string, string> = {
      'Accept': 'application/json',
      'User-Agent': 'Hearth-Harmony/0.2.1'
    };
    const options: http.HttpRequestOptions = {
      method: http.RequestMethod.GET,
      header: headers,
      connectTimeout: 8000,
      readTimeout: 8000,
      expectDataType: http.HttpDataType.STRING
    };
    const response = await httpRequest.request(`${serverUrl}/api/v1/instance`, options);
    if (response.responseCode !== 200) {
      return failure(`服务器返回 HTTP ${response.responseCode}，请确认这是 Hearth 站点地址。`);
    }

    const body = typeof response.result === 'string' ? response.result : '';
    if (body.length === 0) {
      return failure('服务器返回了空响应，请确认这是 Hearth 站点地址。');
    }

    let instance: InstanceInfo | null = null;
    try {
      instance = JSON.parse(body) as InstanceInfo;
    } catch (error) {
      return failure('服务器返回的内容不是有效 JSON，请确认这是 Hearth 站点地址。');
    }

    if (instance === null) {
      return failure('服务器返回的实例信息无效。');
    }
    const name = (instance.name ?? '').trim();
    if (name.length === 0) {
      return failure('服务器返回的实例信息缺少站点名称，请确认这是 Hearth 站点地址。');
    }

    return {
      ok: true,
      data: { serverUrl: serverUrl, instance: instance },
      message: ''
    };
  } catch (error) {
    const err = error as BusinessError;
    console.error(`Hearth: instance probe failed for ${serverUrl}: code=${err.code}, message=${err.message}`);
    return failure('连接失败，请检查服务器地址、网络和站点状态后重试。');
  } finally {
    httpRequest.destroy();
  }
}
