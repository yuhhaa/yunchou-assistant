"""Conservative conversation hints. Never authorizes actions or invents business facts."""

import re
from unicodedata import normalize

ROAD = re.compile(r"堵车|拥堵|延误|推迟|预计晚|晚到|晚点|延时|延迟")
OTHER = re.compile(r"收货.*(?:时间|窗口)|收货窗口|车辆故障|车坏|爆胎|抛锚")
RESET = re.compile(
    r"新异常|重新上报|取消|不是堵车|没有堵车|没堵车|不堵车|不拥堵|没延误|已经恢复|不用登记"
)
UNCERTAIN = re.compile(r"不确定|不知道|说不准|还不清楚|时间待确认")
MINUTES = re.compile(r"(?<![\d.\-负])([0-9]{1,4})\s*分钟")
BARE_MINUTES = re.compile(r"\s*([0-9]{1,4})\s*[。.!！]?\s*")
QUERY = re.compile(
    r"查询|查看|查一下|查查|看一下|看看|处理到哪|(?:处理|恢复|审批|计算)的?(?:进度|状态)|进度怎么样"
)


def is_read_only_query(text):
    return bool(QUERY.search(text))


def conversation_hint(text, history=()):
    """Use user text in the already-authorized history scope, never assistant claims.

    Deliberately supports explicit integer road-delay estimates only. Richer temporal
    expressions remain for the model; they must not silently turn into writes here.
    """
    if is_read_only_query(text):
        return {
            "kind": "QUERY",
            "delay_minutes": None,
            "missing_fields": [],
            "reply": "如需查询异常处理进度，请选择已登记事件；查询配送任务可使用当前订单。",
        }
    road, delay = False, None
    for message in [m["content"] for m in history if m["role"] == "user"] + [text]:
        if is_read_only_query(message):
            continue
        message = re.sub(r"(?i)(?<=\d)\s*min(?:ute)?s?(?![a-z])", "分钟", message)
        if RESET.search(message) or OTHER.search(message):
            road, delay = False, None
            continue
        road = road or bool(ROAD.search(message))
        if road:
            estimates = MINUTES.findall(message)
            if (
                UNCERTAIN.search(message)
                or re.search(
                    r"小时|半分钟|负|[-−]\s*\d|\d\s*(?:到|至|~|～|—)\s*\d|不晚|提前|早到", message
                )
                or ("分钟" in message and not estimates)
                or len(estimates) > 1
            ):
                delay = None
            elif len(estimates) == 1:
                value = int(estimates[0])
                delay = value if 0 <= value <= 1440 else None
            elif delay is None and (answer := BARE_MINUTES.fullmatch(normalize("NFKC", message))):
                value = int(answer[1])
                delay = value if 0 <= value <= 1440 else None
    if road:
        if delay is None:
            return {
                "kind": "ROAD_DELAY",
                "delay_minutes": None,
                "missing_fields": ["delay_minutes"],
                "reply": "预计会延误多少分钟？例如“20分钟”；暂时不确定也可以直接说明。",
            }
        return {
            "kind": "ROAD_DELAY",
            "delay_minutes": delay,
            "missing_fields": [],
            "reply": f"已收到预计延误{delay}分钟的信息，当前尚未完成事件登记。",
        }
    if RESET.search(text):
        reply = "已收到你的更正，本轮不沿用此前的道路延误信息。请说明当前需要处理的事项。"
    elif OTHER.search(text):
        reply = "请说明具体的收货时间调整或车辆故障情况，系统会按异常类型核对所需信息。"
    elif MINUTES.search(text):
        reply = "这段时间对应哪种配送异常？请说明是道路拥堵、收货时间变化还是其他情况。"
    else:
        reply = "请说明遇到的配送异常，例如道路拥堵、收货时间变化或车辆故障。"
    return {"kind": "OTHER", "delay_minutes": None, "missing_fields": [], "reply": reply}
