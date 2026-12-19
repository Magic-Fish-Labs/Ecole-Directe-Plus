import { useContext, useEffect, useMemo, useRef, useState } from "react";
import ContentLoader from "react-content-loader";

import {
    WindowsContainer,
    WindowsLayout,
    Window,
    WindowHeader,
    WindowContent,
} from "../../generic/Window";
import EncodedHTMLDiv from "../../generic/CustomDivs/EncodedHTMLDiv";
import ScrollShadedDiv from "../../generic/CustomDivs/ScrollShadedDiv";
import TextInput from "../../generic/UserInputs/TextInput";
import SegmentedControl from "../../generic/UserInputs/SegmentedControl";
import Button from "../../generic/UserInputs/Button";
import { AppContext } from "../../../App";
import { anonymizeTeacher, removeAccents } from "../../../utils/utils";

import "./Workspaces.css";

const FILTER_MEMBER = "workspaces-member";
const FILTER_ALL = "workspaces-all";
const SKELETON_COUNT = 6;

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

function WorkspaceSkeleton({ animate, theme }) {
    const loaderProps = {
        animate,
        speed: 1,
        backgroundColor: theme === "dark" ? "#63638c" : "#9d9dbd",
        foregroundColor: theme === "dark" ? "#7e7eb2" : "#bcbce3",
    };

    return (
        <li className="workspace-card skeleton" style={{ "--order": -69 }}>
            <ContentLoader {...loaderProps} style={{ width: "60%", height: "20px" }}>
                <rect x="0" y="0" rx="5" ry="5" width="100%" height="100%" />
            </ContentLoader>
            <ContentLoader {...loaderProps} style={{ width: "90%", height: "16px" }}>
                <rect x="0" y="0" rx="5" ry="5" width="100%" height="100%" />
            </ContentLoader>
            <ContentLoader {...loaderProps} style={{ width: "40%", height: "16px" }}>
                <rect x="0" y="0" rx="5" ry="5" width="100%" height="100%" />
            </ContentLoader>
        </li>
    );
}

function WorkspaceCard({ workspace, order, isStreamerModeEnabled }) {
    const author = isStreamerModeEnabled ? anonymizeTeacher(workspace.author) : workspace.author;

    return (
        <li className="workspace-card" data-member={workspace.isMember} style={{ "--order": order, ...(workspace.color ? { "--workspace-color": workspace.color } : {}) }}>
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
        </li>
    );
}

export default function Workspaces({ isLoggedIn, activeAccount, accountType, fetchWorkspaces }) {
    const { useUserSettings, actualDisplayTheme } = useContext(AppContext);
    const settings = useUserSettings();
    const [workspaces, setWorkspaces] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [filter, setFilter] = useState(FILTER_MEMBER);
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
        const normalizedQuery = removeAccents(query.trim().toLowerCase());
        return workspaces
            .filter((workspace) => filter === FILTER_ALL || workspace.isMember)
            .filter((workspace) => !normalizedQuery
                || removeAccents(workspace.title.toLowerCase()).includes(normalizedQuery)
                || removeAccents(workspace.author.toLowerCase()).includes(normalizedQuery))
            .sort((a, b) => (Number(b.isMember) - Number(a.isMember)) || a.title.localeCompare(b.title, "fr"));
    }, [workspaces, filter, query]);

    let content;
    if (!isStudentAccount) {
        content = <p className="workspaces-state">Les espaces de travail ne sont disponibles que pour les comptes élèves pour le moment.</p>;
    } else if (loading) {
        content = (
            <ul className="workspaces-grid" aria-label="Chargement des espaces de travail">
                {Array.from({ length: SKELETON_COUNT }, (_, index) => <WorkspaceSkeleton key={index} animate={settings.get("displayMode") === "quality"} theme={actualDisplayTheme} />)}
            </ul>
        );
    } else if (error) {
        content = (
            <div className="workspaces-state">
                <p>{error}</p>
                <Button onClick={() => setRefreshRequest((value) => value + 1)}>Réessayer</Button>
            </div>
        );
    } else if (visibleWorkspaces.length === 0) {
        content = (
            <p className="workspaces-state">
                {query.trim()
                    ? "Aucun espace ne correspond à votre recherche."
                    : filter === FILTER_MEMBER ? "Vous n'êtes membre d'aucun espace de travail. Un peu de calme avant la tempête de documents." : "Aucun espace de travail disponible."}
            </p>
        );
    } else {
        content = (
            <ul className="workspaces-grid">
                {visibleWorkspaces.map((workspace, index) => (
                    <WorkspaceCard key={workspace.id} workspace={workspace} order={index} isStreamerModeEnabled={settings.get("isStreamerModeEnabled")} />
                ))}
            </ul>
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
                            <ScrollShadedDiv className="workspaces-content" aria-busy={loading}>
                                {isStudentAccount && (
                                    <div className="workspaces-toolbar">
                                        <SegmentedControl
                                            fieldsetName="workspaces-filter"
                                            className="workspaces-filter"
                                            segments={[FILTER_MEMBER, FILTER_ALL]}
                                            displayedSegments={[`Mes espaces (${memberCount})`, `Tous (${workspaces.length})`]}
                                            selected={filter}
                                            onChange={setFilter}
                                        />
                                        <TextInput
                                            textType="search"
                                            placeholder="Rechercher un espace"
                                            className="workspaces-search"
                                            value={query}
                                            onChange={(event) => setQuery(event.target.value)}
                                        />
                                        <Button onClick={() => setRefreshRequest((value) => value + 1)} disabled={loading}>Actualiser</Button>
                                    </div>
                                )}
                                {content}
                            </ScrollShadedDiv>
                        </WindowContent>
                    </Window>
                </WindowsLayout>
            </WindowsContainer>
        </div>
    );
}
