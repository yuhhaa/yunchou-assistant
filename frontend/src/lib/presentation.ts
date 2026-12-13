import type { Incident } from "../api/types";
import { ApiError } from "../api/client";
import { label, time } from "./format";

export function vehicleName(vehicle: { vehicle_no?: string; vehicle_id: string } | undefined) {
  return vehicle?.vehicle_no?.trim() || vehicle?.vehicle_id || "车辆待确认";
}

export function incidentName(incident: Incident) {
  return [label(incident.event_type), incident.reported_at ? `${time(incident.reported_at)} 上报` : ""]
    .filter(Boolean)
    .join(" · ");
}

export function minutes(value: number | null | undefined) {
  return value == null ? "待确认" : `${value}分钟`;
}

export function distance(value: number | null | undefined) {
  return value == null ? "待确认" : `${(value / 1000).toFixed(1)}公里`;
}

export function userError(error: unknown) {
  if (error instanceof ApiError) {
    if (error.code === "RESOURCE_BUSY") return "这次会话仍有任务在处理，请先查询原操作。";
    const messages: Record<number, string> = {
      400: "提交内容有误，请检查表单后重试。",
      401: "登录信息无效或已过期，请重新登录。",
      403: "当前账号没有权限执行此操作。",
      404: "找不到这条记录，或当前账号无权访问。",
      409: "任务状态已变化，请刷新后核对最新进度。",
      422: "还需要补充信息，请检查填写内容。",
      429: "操作过于频繁，请稍后重试。",
    };
    if (error.status === 0) return error.message.startsWith("请求超时")
      ? "等待响应超时。涉及提交时，请先查询原操作结果。"
      : "暂时无法连接业务服务，请稍后重试。";
    return messages[error.status] || "业务服务暂时无法完成操作，请稍后重试。";
  }
  if (error instanceof Error && !/[{}\[\]<>]|(?:error|exception|stack trace)\b/i.test(error.message) && /[\u3400-\u9fff]/.test(error.message.split("\n")[0] ?? ""))
    return error.message.split("\n")[0]!;
  return "本次操作未完成，请稍后重试。";
}
