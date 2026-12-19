import { useContext, useEffect, useMemo, useRef, useState } from "react";

import {
    WindowsContainer,
    WindowsLayout,
    Window,
    WindowHeader,
    WindowContent,
} from "../../generic/Window";
import EncodedHTMLDiv from "../../generic/CustomDivs/EncodedHTMLDiv";
import { AppContext } from "../../../App";
import { anonymizeTeacher } from "../../../utils/utils";

import "./Workspaces.css";

const FILTERS = [
    { id: "member", label: "Mes espaces" },
    { id: "all", label: "Tous" },
];

function normalizeWorkspace(workspace) {
    return {
        id: workspace.id,
        title: String(workspace.titre || "Espace sans titre").trim(),
        summary: workspace.resume || "",
        author: String(workspace.creePar || "").trim(),
        membersCount: Number(workspace.nbMembres) || 0,
        createdAt: workspace.creeLe || "",
        isMember: Boolean(workspace.estMembre),
        isPublic: Boolean(workspace.public),
        isOpen: Boolean(workspace.ouvert),
        hasCloud: Boolean(workspace.cloud),
        hasDiscussion: Boolean(workspace.discussion),
        hasAgenda: Boolean(workspace.agenda),
        color: /^#[0-9a-f]{6}$/i.test(workspace.couleurEvenementAgenda ?? "") ? workspace.couleurEvenementAgenda : null,
    };
}

function WorkspaceCard({ workspace, isStreamerModeEnabled }) {
    const author = isStreamerModeEnabled ? anonymizeTeacher(workspace.author) : workspace.author;

    return (
        <article className="workspace-card" style={workspace.color ? { "--workspace-color": workspace.color } : undefined}>
            <header className="workspace-card-header">
                <h3>{workspace.title}</h3>
                <div className="workspace-badges">
                    {workspace.isMember && <span className="workspace-badge member">Membre</span>}
                    {workspace.isPublic && <span className="workspace-badge">Public</span>}
                    {workspace.isOpen && !workspace.isMember && <span className="workspace-badge">Ouvert</span>}
                </div>
            </header>
            {workspace.summary && <EncodedHTMLDiv className="workspace-summary">{workspace.summary}</EncodedHTMLDiv>}
            <dl className="workspace-meta">
                {author && <div><dt>Créé par</dt><dd>{author}</dd></div>}
                {workspace.membersCount > 0 && <div><dt>Membres</dt><dd>{workspace.membersCount}</dd></div>}
                {workspace.createdAt && <div><dt>Créé le</dt><dd>{workspace.createdAt}</dd></div>}
            </dl>
            <ul className="workspace-features" aria-label="Fonctionnalités de l'espace">
                {workspace.hasCloud && <li>Cloud</li>}
                {workspace.hasDiscussion && <li>Discussion</li>}
                {workspace.hasAgenda && <li>Agenda</li>}
            </ul>
        </article>
    );
}

export default function Workspaces({ isLoggedIn, activeAccount, accountType, fetchWorkspaces }) {
    const { useUserSettings } = useContext(AppContext);
    const settings = useUserSettings();
    const [workspaces, setWorkspaces] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [filter, setFilter] = useState("member");
    const [query, setQuery] = useState("");
    const [refreshRequest, setRefreshRequest] = useState(0);
    const fetchWorkspacesRef = useRef(fetchWorkspaces);
    fetchWorkspacesRef.current = fetchWorkspaces;

    const isStudentAccount = accountType === "E";

    useEffect(() => {
        if (!isLoggedIn || !isStudentAccount) return undefined;

        let active = true;
        const controller = new AbortController();
        setLoading(true);
        setError("");

        fetchWorkspacesRef.current(controller)
            .then((data) => {
                if (active) setWorkspaces(data.map(normalizeWorkspace));
            })
            .catch((fetchError) => {
                if (active && fetchError?.name !== "AbortError") {
                    setError(fetchError?.message || "Impossible de charger les espaces de travail.");
                }
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
            controller.abort();
        };
    }, [isLoggedIn, isStudentAccount, activeAccount, refreshRequest]);

    const memberCount = workspaces.filter((workspace) => workspace.isMember).length;

    const visibleWorkspaces = useMemo(() => {
        const normalizedQuery = query.trim().toLowerCase();
        return workspaces
            .filter((workspace) => filter === "all" || workspace.isMember)
            .filter((workspace) => !normalizedQuery
                || workspace.title.toLowerCase().includes(normalizedQuery)
                || workspace.author.toLowerCase().includes(normalizedQuery))
            .sort((a, b) => (Number(b.isMember) - Number(a.isMember)) || a.title.localeCompare(b.title, "fr"));
    }, [workspaces, filter, query]);

    let content;
    if (!isStudentAccount) {
        content = <p className="workspaces-state">Les espaces de travail ne sont disponibles que pour les comptes élèves pour le moment.</p>;
    } else if (loading) {
        content = <p className="workspaces-state">Chargement des espaces de travail…</p>;
    } else if (error) {
        content = (
            <div className="workspaces-state">
                <p>{error}</p>
                <button type="button" className="workspaces-button" onClick={() => setRefreshRequest((value) => value + 1)}>Réessayer</button>
            </div>
        );
    } else if (visibleWorkspaces.length === 0) {
        content = (
            <p className="workspaces-state">
                {query.trim()
                    ? "Aucun espace ne correspond à ta recherche."
                    : filter === "member" ? "Tu n'es membre d'aucun espace de travail." : "Aucun espace de travail disponible."}
            </p>
        );
    } else {
        content = (
            <div className="workspaces-grid">
                {visibleWorkspaces.map((workspace) => (
                    <WorkspaceCard key={workspace.id} workspace={workspace} isStreamerModeEnabled={settings.get("isStreamerModeEnabled")} />
                ))}
            </div>
        );
    }

    return (
        <div id="workspaces-page">
            <WindowsContainer name="workspaces">
                <WindowsLayout direction="row" ultimateContainer={true}>
                    <Window allowFullscreen={true} className="workspaces-window">
                        <WindowHeader>
                            <h2>Espaces de travail</h2>
                        </WindowHeader>
                        <WindowContent>
                            <section className="workspaces-content" aria-busy={loading}>
                                {isStudentAccount && (
                                    <div className="workspaces-toolbar">
                                        <div className="workspaces-filters" role="tablist" aria-label="Filtrer les espaces">
                                            {FILTERS.map((item) => (
                                                <button
                                                    key={item.id}
                                                    type="button"
                                                    role="tab"
                                                    aria-selected={filter === item.id}
                                                    className={filter === item.id ? "active" : ""}
                                                    onClick={() => setFilter(item.id)}
                                                >
                                                    {item.label}{item.id === "member" ? ` (${memberCount})` : ` (${workspaces.length})`}
                                                </button>
                                            ))}
                                        </div>
                                        <input
                                            type="search"
                                            className="workspaces-search"
                                            placeholder="Rechercher un espace"
                                            aria-label="Rechercher un espace"
                                            value={query}
                                            onChange={(event) => setQuery(event.target.value)}
                                        />
                                        <button type="button" className="workspaces-button" onClick={() => setRefreshRequest((value) => value + 1)} disabled={loading}>Actualiser</button>
                                    </div>
                                )}
                                {content}
                            </section>
                        </WindowContent>
                    </Window>
                </WindowsLayout>
            </WindowsContainer>
        </div>
    );
}
