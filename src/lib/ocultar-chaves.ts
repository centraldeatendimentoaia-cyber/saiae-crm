/**
 * A libsignal (dependência do Baileys) imprime o objeto de sessão inteiro, com as chaves privadas, em console.info/warn
 * ("Closing session:", "Opening session:", "Removing old closed session:", "Session already closed"). Troca o objeto por
 * um aviso antes de ele chegar ao log; a frase continua aparecendo.
 */
const ehSessaoSignal = (a: unknown) => !!a && typeof a === "object" && ("currentRatchet" in a || "_chains" in a);

export function ocultarChavesNoConsole(alvo: Console = console): void {
    for (const nivel of ["log", "info", "warn", "error"] as const) {
        const original = alvo[nivel].bind(alvo);
        alvo[nivel] = (...args: unknown[]) => original(...args.map((a) => (ehSessaoSignal(a) ? "[sessão omitida]" : a)));
    }
}
