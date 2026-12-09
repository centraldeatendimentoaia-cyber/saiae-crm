import { NextRequest, NextResponse } from "next/server";
import { logger } from "@/lib/logger";
import { lerPeriodo } from "@/modules/metricas/periodo";
import { autorizar, responder } from "@/modules/pipeline/rota";
import { csvRelatorioPipeline } from "@/modules/pipeline/relatorio-csv";
import { gerarRelatorio } from "@/modules/pipeline/servico";

/**
 * GET /api/pipelines/[sessionId]/relatorio?de=AAAA-MM-DD&ate=AAAA-MM-DD[&pipelineId=][&formato=csv]
 * Números do pipeline no período (chegaram, agendaram, fecharam, valor ganho, perdas por motivo), cada um com
 * confirmado/inferido/desconhecido separados. Quem não é o dono do número recebe só os próprios negócios.
 * Nunca devolve nome, telefone nem conteúdo de mensagem.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ sessionId: string }> }) {
    const { sessionId } = await params;
    const a = await autorizar(request, sessionId);
    if ("resposta" in a) return a.resposta;
    const q = request.nextUrl.searchParams;
    const lido = lerPeriodo({ de: q.get("de"), ate: q.get("ate") });
    if (!lido.ok) return NextResponse.json({ status: false, message: lido.mensagem }, { status: 400 });
    const formato = q.get("formato");
    if (formato !== null && formato !== "json" && formato !== "csv") return NextResponse.json({ status: false, message: "Formato inválido. Use json ou csv." }, { status: 400 });

    try {
        const { periodo } = lido;
        const r = await gerarRelatorio(a.ctx, periodo.inicio, periodo.fim, q.get("pipelineId") ?? undefined);
        if (!r.ok || formato !== "csv") {
            return responder(r.ok ? { ok: true, data: { ...r.data, periodo: { de: periodo.de, ate: periodo.ate } } } : r);
        }
        return new NextResponse(csvRelatorioPipeline(r.data.relatorio), {
            status: 200,
            headers: {
                "Content-Type": "text/csv; charset=utf-8",
                "Content-Disposition": `attachment; filename="pipeline-${periodo.de}-a-${periodo.ate}.csv"`,
                "Cache-Control": "no-store",
            },
        });
    } catch (e) {
        logger.error("Pipeline", "falha ao gerar o relatório:", e);
        return NextResponse.json({ status: false, message: "Não foi possível gerar o relatório agora." }, { status: 500 });
    }
}
