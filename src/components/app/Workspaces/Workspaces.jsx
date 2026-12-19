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
import TextInput from "../../generic/UserInputs/TextInput";
import SegmentedControl from "../../generic/UserInputs/SegmentedControl";
import Button from "../../generic/UserInputs/Button";
import FolderIcon from "../../graphics/FolderIcon";
import { AppContext } from "../../../App";
import { anonymizeTeacher, removeAccents, textToHSL } from "../../../utils/utils";

import "./Workspaces.css";

const FILTER_MEMBER = "workspaces-member";
const FILTER_ALL = "workspaces-all";
const SKELETON_COUNT = 4;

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
    };
}

function workspaceColors(workspace, theme) {
    const [h, s, l] = textToHSL(workspace.title);
    return theme === "dark"
        ? { "--workspace-main-color": `hsl(${h}, ${s}%, ${l}%)`, "--workspace-bg-color": `hsla(${h}, ${s}%, ${l}%, .2)` }
        : { "--workspace-main-color": `hsl(${h}, ${s - 20}%, ${l - 30}%)`, "--workspace-bg-color": `hsla(${h}, ${s - 20}%, ${l - 30}%, .2)` };
}

function WorkspaceRow({ workspace, selected, onSelect, theme }) {
    return (
        <li>
            <button
                type="button"
                className={`workspace-row${selected ? " selected" : ""}${workspace.isMember ? "" : " not-member"}`}
                style={workspaceColors(workspace, theme)}
                onClick={() => onSelect(workspace.id)}
                aria-pressed={selected}
            >
                <span className="workspace-row-icon"><FolderIcon /></span>
                <span className="workspace-row-title">{workspace.title}</span>
                <span className="workspace-row-tag">{workspace.isMember ? "Membre" : "Ouvert"}</span>
            </button>
        </li>
    );
}

function WorkspaceDetails({ workspace, theme, isStreamerModeEnabled }) {
    if (!workspace) {
        return (
            <div className="workspace-details empty">
                <FolderIcon className="workspace-empty-icon" />
                <p>Sélectionnez un espace de travail pour voir son contenu.</p>
            </div>
        );
    }

    const author = isStreamerModeEnabled ? anonymizeTeacher(workspace.author) : workspace.author;
    const features = [
        workspace.hasCloud && "Cloud",
        workspace.hasDiscussion && "Discussion",
        workspace.hasAgenda && "Agenda",
    ].filter(Boolean);

    return (
        <article className="workspace-details" style={workspaceColors(workspace, theme)}>
            <header className="workspace-details-header">
                <h3>{workspace.title}</h3>
                <p>
                    {author && <>Créé par {author}</>}
                    {author && workspace.createdAt && " · "}
                    {workspace.createdAt && <>le {workspace.createdAt}</>}
                </p>
            </header>
            <div className="workspace-details-body">
                <ul className="workspace-info-list">
                    {author && <li><span className="workspace-info-label">Créé par</span><span className="workspace-info-value">{author}</span></li>}
                    {workspace.createdAt && <li><span className="workspace-info-label">Créé le</span><span className="workspace-info-value">{workspace.createdAt.split(" à ")[0]}</span><span className="workspace-info-extra">{workspace.createdAt.split(" à ")[1] ?? ""}</span></li>}
                    {["Cloud", "Discussion", "Agenda"].map((feature) => (
                        <li key={feature} className={features.includes(feature) ? "" : "disabled"}>
                            <span className="workspace-info-label">{feature}</span>
                            <span className="workspace-info-value">{features.includes(feature) ? "Activé" : "Désactivé"}</span>
                        </li>
                    ))}
                    <li>
                        <span className="workspace-info-label">Accès</span>
                        <span className="workspace-info-value">{workspace.isMember ? "Membre" : workspace.isOpen ? "Ouvert" : "Fermé"}</span>
                        <span className="workspace-info-extra">{workspace.isPublic ? "Public" : "Privé"}</span>
                    </li>
                </ul>
                {workspace.summary && (
                    <section className="workspace-card">
                        <h4>Description</h4>
                        <EncodedHTMLDiv className="workspace-summary">{workspace.summary}</EncodedHTMLDiv>
                    </section>
                )}
            </div>
        </article>
    );
}

function WorkspaceSkeleton({ animate, theme }) {
    return (
        <li className="workspace-row skeleton">
            <ContentLoader
                animate={animate}
                speed={1}
                backgroundColor={theme === "dark" ? "#63638c" : "#9d9dbd"}
                foregroundColor={theme === "dark" ? "#7e7eb2" : "#bcbce3"}
                style={{ width: "70%", height: "18px" }}
            >
                <rect x="0" y="0" rx="5" ry="5" width="100%" height="100%" />
            </ContentLoader>
        </li>
    );
}

export default function Workspaces({ isLoggedIn, activeAccount, accountType, fetchWorkspaces }) {
    const { useUserSettings, actualDisplayTheme } = useContext(AppContext);
    const settings = useUserSettings();
    const [workspaces, setWorkspaces] = useState([]);
    const [selectedId, setSelectedId] = useState(null);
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

    useEffect(() => {
        if (!visibleWorkspaces.some((workspace) => workspace.id === selectedId)) {
            setSelectedId(visibleWorkspaces[0]?.id ?? null);
        }
    }, [visibleWorkspaces, selectedId]);

    const selectedWorkspace = workspaces.find((workspace) => workspace.id === selectedId) ?? null;

    let list;
    if (!isStudentAccount) {
        list = <p className="workspaces-state">Les espaces de travail ne sont disponibles que pour les comptes élèves pour le moment.</p>;
    } else if (loading) {
        list = (
            <ul className="workspaces-list" aria-label="Chargement des espaces de travail">
                {Array.from({ length: SKELETON_COUNT }, (_, index) => <WorkspaceSkeleton key={index} animate={settings.get("displayMode") === "quality"} theme={actualDisplayTheme} />)}
            </ul>
        );
    } else if (error) {
        list = (
            <div className="workspaces-state">
                <p>{error}</p>
                <Button onClick={() => setRefreshRequest((value) => value + 1)}>Réessayer</Button>
            </div>
        );
    } else if (visibleWorkspaces.length === 0) {
        list = (
            <p className="workspaces-state">
                {query.trim()
                    ? "Aucun espace ne correspond à votre recherche."
                    : filter === FILTER_MEMBER ? "Vous n'êtes membre d'aucun espace de travail." : "Aucun espace de travail disponible."}
            </p>
        );
    } else {
        list = (
            <ul className="workspaces-list">
                {visibleWorkspaces.map((workspace) => (
                    <WorkspaceRow key={workspace.id} workspace={workspace} selected={workspace.id === selectedId} onSelect={setSelectedId} theme={actualDisplayTheme} />
                ))}
            </ul>
        );
    }

    return (
        <div id="workspaces-page">
            <WindowsContainer name="workspaces">
                <WindowsLayout direction="row" ultimateContainer={true}>
                    <Window className="workspaces-list-window">
                        <WindowHeader>
                            <h2>Mes espaces</h2>
                        </WindowHeader>
                        <WindowContent className="workspaces-list-container">
                            {isStudentAccount && (
                                <>
                                    <SegmentedControl
                                        fieldsetName="workspaces-filter"
                                        className="workspaces-filter"
                                        segments={[FILTER_MEMBER, FILTER_ALL]}
                                        displayedSegments={[`Membre (${memberCount})`, `Tous (${workspaces.length})`]}
                                        selected={filter}
                                        onChange={setFilter}
                                    />
                                    <TextInput
                                        textType="search"
                                        placeholder="Rechercher"
                                        className="workspaces-search"
                                        value={query}
                                        onChange={(event) => setQuery(event.target.value)}
                                    />
                                </>
                            )}
                            {list}
                        </WindowContent>
                    </Window>
                    <Window growthFactor={2.5} allowFullscreen={true} className="workspaces-details-window">
                        <WindowHeader>
                            <h2>Espace de travail</h2>
                        </WindowHeader>
                        <WindowContent className="workspaces-details-container">
                            <WorkspaceDetails workspace={selectedWorkspace} theme={actualDisplayTheme} isStreamerModeEnabled={settings.get("isStreamerModeEnabled")} />
                        </WindowContent>
                    </Window>
                </WindowsLayout>
            </WindowsContainer>
        </div>
    );
}
