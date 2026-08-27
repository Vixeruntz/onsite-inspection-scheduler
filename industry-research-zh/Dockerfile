# industry-research-zh —— 跨电脑可复用的运行时（与用哪个 agent 无关）
# 三个 agent 都只是 shell 出去在本机/容器内跑同一套 Python，因此本镜像对它们通用。
#
# 构建： docker build -t industry-research-zh .
# 用法： docker run --rm -v "$PWD:/work" -w /work industry-research-zh \
#          python /skill/scripts/build_report.py report.md -o report.pdf
#   （把你的报告工作目录挂到 /work；技能本体在镜像内的 /skill）

FROM python:3.12-slim

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8

# WeasyPrint 的系统级 native 依赖（pip 装不了，必须用 apt） + 系统中文字体兜底 + curl 备用下载字体
RUN apt-get update && apt-get install -y --no-install-recommends \
        libpango-1.0-0 \
        libpangocairo-1.0-0 \
        libpangoft2-1.0-0 \
        libcairo2 \
        libgdk-pixbuf-2.0-0 \
        libffi-dev \
        libharfbuzz0b \
        libfribidi0 \
        shared-mime-info \
        fonts-noto-cjk \
        fontconfig \
        curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /skill

# 先装 Python 依赖（利用层缓存）
COPY requirements.txt .
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

# 再拷贝技能本体
COPY . .

# 若构建上下文里 assets/fonts/ 为空（例如未随仓库带字体），从公开镜像补齐内置字体；
# 失败也不致命，因为上面已装系统 fonts-noto-cjk 作为兜底。
RUN bash setup.sh --fonts-only || true \
    && fc-cache -f >/dev/null 2>&1 || true

# 冒烟测试：确认 WeasyPrint 与中文出图链路可用，且可选数据源 SDK 已装（构建期即暴露问题）
RUN python scripts/make_chart.py --demo --out /tmp/_smoke.png >/dev/null && \
    python -c "import weasyprint, markdown, matplotlib, tavily; print('runtime OK:', weasyprint.__version__)"

# 提示：运行时把 Tavily key 注入容器（可选）——
#   docker run --rm -e TAVILY_API_KEY -v "$PWD:/work" -w /work industry-research-zh \
#     python /skill/scripts/tavily_search.py check

CMD ["/bin/bash"]
