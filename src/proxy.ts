import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { paginaSoParaSuperadmin } from "@/lib/superadmin-pages";

async function ehSuperadminNoBanco(userId: string | undefined): Promise<boolean> {
    if (!userId) return false;
    try {
        const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
        return u?.role === "SUPERADMIN";
    } catch {
        return false;
    }
}

export async function proxy(request: NextRequest) {
    const { pathname } = request.nextUrl;

    // Public routes that don't require authentication
    const publicRoutes = ["/auth/login", "/auth/register", "/api/auth", "/terms", "/privacy"];

    // Check if it's a public route
    const isPublicRoute = publicRoutes.some(route => pathname.startsWith(route));

    // Allow Next.js internals and favicon only
    if (
        pathname.startsWith("/_next") ||
        pathname === "/favicon.ico"
    ) {
        return NextResponse.next();
    }

    // Allow known static asset extensions in root path only (e.g. /vercel.svg)
    const staticExtensions = [".svg", ".ico", ".png", ".jpg", ".jpeg", ".webp", ".woff", ".woff2", ".ttf"];
    if (pathname.lastIndexOf("/") === 0 && staticExtensions.some(ext => pathname.endsWith(ext))) {
        return NextResponse.next();
    }

    // Imagem de postagem agendada: a Meta baixa daqui; a rota só serve token aleatório de 48 hex
    if (pathname.startsWith("/api/public-media/")) {
        return NextResponse.next();
    }

    // Webhook da WhatsApp Cloud API (Meta): público; a rota valida token (GET) e assinatura HMAC (POST)
    if (pathname === "/api/whatsapp/webhook") {
        return NextResponse.next();
    }

    // Webhook de mensagens do Instagram/Página (Meta): público; a rota valida token (GET) e assinatura HMAC (POST)
    if (pathname === "/api/social/webhook") {
        return NextResponse.next();
    }

    // Eventos Comanda → CRM (contrato SAI-001): público; a rota valida a assinatura HMAC por barraca e a janela de 5 min
    if (pathname === "/api/integracao/comanda/v1/eventos" || pathname === "/api/integracao/comanda/v1/codigo-verificacao" || pathname === "/api/integracao/comanda/v1/ia-consumo" || pathname === "/api/integracao/comanda/v1/ia-dono-pedir-confirmacao" || pathname === "/api/integracao/comanda/v1/ia-apagar-conversas" || pathname === "/api/integracao/comanda/v1/whatsapp-conexao" || pathname === "/api/integracao/comanda/v1/whatsapp-disparos") {
        return NextResponse.next();
    }

    // API routes: Check for API key or session
    if (pathname.startsWith("/api/")) {
        // Skip auth endpoints
        if (pathname.startsWith("/api/auth")) {
            return NextResponse.next();
        }

        // Check for API key in header
        const apiKey = request.headers.get("x-api-key");
        if (apiKey) {
            // API key auth will be validated in the route handler
            return NextResponse.next();
        }

        // Webhook da Stripe: público; a rota valida a assinatura Stripe-Signature (400 se inválida).
        // Só o caminho exato: qualquer outra rota /api/stripe/* continua exigindo sessão.
        if (pathname === "/api/stripe/webhook") {
            return NextResponse.next();
        }

        // Check for session auth
        const session = await auth();
        if (!session?.user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        return NextResponse.next();
    }

    // Dashboard routes: Require login
    if (pathname.startsWith("/dashboard")) {
        const session = await auth();

        if (!session?.user) {
            const loginUrl = new URL("/auth/login", request.url);
            loginUrl.searchParams.set("callbackUrl", pathname);
            return NextResponse.redirect(loginUrl);
        }

        // Páginas só do SUPERADMIN: esconder no menu não basta, barra também a URL digitada. O papel vem do banco (o do
        // token JWT só muda no próximo login, então um superadmin rebaixado continuaria entrando). O proxy do Next 16 roda
        // em Node (o auth() acima já carrega o Prisma), então a consulta é possível; se falhar, nega (falha fechada).
        if (paginaSoParaSuperadmin(pathname) && !(await ehSuperadminNoBanco(session.user.id))) {
            return NextResponse.redirect(new URL("/dashboard", request.url));
        }

        return NextResponse.next();
    }

    // Root path — redirect to dashboard if logged in
    if (pathname === "/") {
        const session = await auth();
        if (session?.user) {
            return NextResponse.redirect(new URL("/dashboard", request.url));
        }
        return NextResponse.next();
    }

    // Public routes
    if (isPublicRoute) {
        const session = await auth();
        if (session?.user && (pathname.startsWith("/auth/login") || pathname.startsWith("/auth/register"))) {
            return NextResponse.redirect(new URL("/dashboard", request.url));
        }
        return NextResponse.next();
    }

    // Default: require auth for everything else
    const session = await auth();
    if (!session?.user) {
        const loginUrl = new URL("/auth/login", request.url);
        loginUrl.searchParams.set("callbackUrl", pathname);
        return NextResponse.redirect(loginUrl);
    }

    return NextResponse.next();
}

export const config = {
    matcher: [
        "/((?!_next/static|_next/image|favicon.ico).*)",
    ],
};
