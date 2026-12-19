import { memo, useContext, useEffect, useMemo, useRef, useState } from "react";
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
import DefaultFileIcon from "../../graphics/file/DefaultFileIcon";
import DownloadIcon from "../../graphics/DownloadIcon";
import PopUp from "../../generic/PopUps/PopUp";
import { AppContext } from "../../../App";
import { anonymizeTeacher, removeAccents, textToHSL } from "../../../utils/utils";

import "./Workspaces.css";

const FILTER_MEMBER = "workspaces-member";
const FILTER_ALL = "workspaces-all";
const SKELETON_COUNT = 4;
const MAX_CACHED_FILES = 15;
const MAX_CACHED_BYTES = 40 * 1024 * 1024; // 40 Mo maximum gardés en mémoire

// Caches gardés entre deux visites de la page pour éviter de recharger ce qui l'a déjà été
const workspacesCache = new Map(); // compte -> liste des espaces
const cloudCache = new Map(); // espace -> arborescence du cloud déjà chargée
const fileCache = new Map(); // chemin du fichier -> Blob

async function getCloudFile(fetchFile, fileId, workspaceId) {
    if (fileCache.has(fileId)) return fileCache.get(fileId);
    const blob = await fetchFile(fileId, workspaceId);
    if (blob.size <= MAX_CACHED_BYTES / 2) {
        fileCache.set(fileId, blob);
        let total = [...fileCache.values()].reduce((sum, cached) => sum + cached.size, 0);
        while (fileCache.size > MAX_CACHED_FILES || total > MAX_CACHED_BYTES) {
            const oldestKey = fileCache.keys().next().value;
            total -= fileCache.get(oldestKey).size;
            fileCache.delete(oldestKey);
        }
    }
    return blob;
}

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

const colorsCache = new Map(); // textToHSL calcule un sha256 : on évite de le refaire à chaque rendu

function workspaceColors(workspace, theme) {
    const key = `${theme}|${workspace.title}`;
    if (!colorsCache.has(key)) colorsCache.set(key, computeColors(workspace.title, theme));
    return colorsCache.get(key);
}

// Seuls les liens http(s) sont autorisés (évite les liens "javascript:" venant du cloud)
function safeUrl(url) {
    try {
        const parsed = new URL(url);
        return ["http:", "https:"].includes(parsed.protocol) ? parsed.href : undefined;
    } catch {
        return undefined;
    }
}

function computeColors(title, theme) {
    const [h, s, l] = textToHSL(title);
    return theme === "dark"
        ? { "--workspace-main-color": `hsl(${h}, ${s}%, ${l}%)`, "--workspace-bg-color": `hsla(${h}, ${s}%, ${l}%, .2)` }
        : { "--workspace-main-color": `hsl(${h}, ${s - 20}%, ${l - 30}%)`, "--workspace-bg-color": `hsla(${h}, ${s - 20}%, ${l - 30}%, .2)` };
}

const WorkspaceRow = memo(function WorkspaceRow({ workspace, selected, onSelect, theme }) {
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
                <span className="workspace-row-tag">{workspace.isMember ? "Membre" : workspace.isOpen ? "Ouvert" : "Fermé"}</span>
            </button>
        </li>
    );
});

function formatSize(bytes) {
    if (!bytes) return "";
    const units = ["o", "Ko", "Mo", "Go"];
    let value = bytes;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value.toFixed(unit === 0 ? 0 : 1).replace(".", ",")} ${units[unit]}`;
}

const PREVIEW_TYPES = {
    pdf: "application/pdf",
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    txt: "text/plain",
};

async function downloadCloudFile(node, workspaceId, fetchFile) {
    const blob = await getCloudFile(fetchFile, node.id, workspaceId);
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = node.name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

function isPreviewable(node) {
    return Boolean(PREVIEW_TYPES[node.file?.extension?.toLowerCase()]);
}

function updateNode(node, targetId, newNode) {
    if (node.id === targetId) return newNode;
    return { ...node, children: node.children.map((child) => updateNode(child, targetId, newNode)) };
}

function findNode(node, targetId) {
    if (!node) return null;
    if (node.id === targetId) return node;
    for (const child of node.children) {
        const found = findNode(child, targetId);
        if (found) return found;
    }
    return null;
}

function FilePreview({ node, workspaceId, fetchFile, onClose }) {
    const [url, setUrl] = useState(null);
    const [error, setError] = useState("");
    const extension = node.file.extension.toLowerCase();
    const mimeType = PREVIEW_TYPES[extension];

    useEffect(() => {
        let active = true;
        let objectUrl = null;
        getCloudFile(fetchFile, node.id, workspaceId)
            .then((blob) => {
                if (!active) return;
                if (!(blob instanceof Blob)) throw new Error();
                objectUrl = URL.createObjectURL(new Blob([blob], { type: mimeType }));
                setUrl(objectUrl);
            })
            .catch(() => {
                if (active) setError("Impossible d'afficher ce fichier.");
            });
        return () => {
            active = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [node.id]);

    return (
        <PopUp className="cloud-preview-pop-up" onClose={onClose}>
            <div className="cloud-preview">
                <div className="cloud-preview-header">
                    <h3>{node.name}</h3>
                    <Button onClick={() => downloadCloudFile(node, workspaceId, fetchFile).catch(() => {})}>Télécharger</Button>
                </div>
                <div className="cloud-preview-content">
                    {error
                        ? <p className="workspaces-state">{error}</p>
                        : !url
                            ? <p className="workspaces-state">Chargement de l'aperçu…</p>
                            : mimeType.startsWith("image/")
                                ? <img src={url} alt={node.name} />
                                : <iframe src={url} title={node.name} />}
                </div>
            </div>
        </PopUp>
    );
}

function CloudExplorer({ workspace, fetchWorkspaceCloud, fetchFile }) {
    const { actualDisplayTheme } = useContext(AppContext);
    const [previewNode, setPreviewNode] = useState(null);
    const [fileQuery, setFileQuery] = useState("");
    const [notice, setNotice] = useState("");
    const openFile = (node) => {
        if (isPreviewable(node)) {
            setPreviewNode(node);
        } else {
            downloadCloudFile(node, workspace.id, fetchFile).catch(() => setNotice("Impossible de télécharger ce fichier."));
        }
    };
    const [root, setRoot] = useState(() => cloudCache.get(workspace.id) ?? null);
    const [path, setPath] = useState([]);
    const [loading, setLoading] = useState(() => !cloudCache.has(workspace.id));
    const [error, setError] = useState("");
    const [retry, setRetry] = useState(0);
    const fetchRef = useRef(fetchWorkspaceCloud);
    fetchRef.current = fetchWorkspaceCloud;

    const currentId = path[path.length - 1] ?? root?.id;
    const currentFolder = findNode(root, currentId);

    useEffect(() => {
        if (root) cloudCache.set(workspace.id, root);
    }, [root, workspace.id]);

    useEffect(() => {
        if (retry === 0 && cloudCache.has(workspace.id)) return undefined;
        let active = true;
        const controller = new AbortController();
        setLoading(true);
        setError("");
        fetchRef.current(workspace.id, "", controller)
            .then((node) => {
                if (!active) return;
                setRoot(node);
                setPath([]);
            })
            .catch((fetchError) => {
                if (active && fetchError?.name !== "AbortError") setError(fetchError?.message || "Impossible de charger les fichiers.");
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
            controller.abort();
        };
    }, [workspace.id, retry]);

    useEffect(() => {
        if (!currentFolder || currentFolder.isLoaded || currentFolder.id === root?.id) return undefined;
        let active = true;
        const controller = new AbortController();
        setLoading(true);
        // EcoleDirecte attend un chemin relatif à la racine de l'espace (sinon le préfixe est dupliqué)
        const relativeId = root && currentFolder.id.startsWith(root.id) ? currentFolder.id.slice(root.id.length) : currentFolder.id;
        fetchRef.current(workspace.id, relativeId, controller)
            .then((node) => {
                if (!active || !node) return;
                const loadedFolder = findNode(node, currentFolder.id) ?? node;
                setRoot((oldRoot) => updateNode(oldRoot, currentFolder.id, { ...loadedFolder, id: currentFolder.id, name: currentFolder.name, isLoaded: true }));
            })
            .catch((fetchError) => {
                if (active && fetchError?.name !== "AbortError") setError(fetchError?.message || "Impossible d'ouvrir ce dossier.");
            })
            .finally(() => {
                if (active) setLoading(false);
            });
        return () => {
            active = false;
            controller.abort();
        };
    }, [currentFolder?.id, currentFolder?.isLoaded]);

    const breadcrumb = [root, ...path.map((id) => findNode(root, id))].filter(Boolean);
    const normalizedFileQuery = removeAccents(fileQuery.trim().toLowerCase());
    const children = [...(currentFolder?.children ?? [])]
        .filter((node) => !normalizedFileQuery || removeAccents(node.name.toLowerCase()).includes(normalizedFileQuery))
        .sort((a, b) => (
        (Number(b.type === "folder") - Number(a.type === "folder")) || a.name.localeCompare(b.name, "fr")
    ));
    const folders = children.filter((node) => node.type === "folder");
    const others = children.filter((node) => node.type !== "folder");

    let content;
    if (error) {
        content = (
            <div className="workspaces-state">
                <p>{error}</p>
                <Button onClick={() => setRetry((value) => value + 1)}>Réessayer</Button>
            </div>
        );
    } else if (loading && !currentFolder?.children.length) {
        content = (
            <ul className="cloud-folders" aria-label="Chargement des fichiers">
                {Array.from({ length: 6 }, (_, index) => <li key={index} className="cloud-folder cloud-skeleton" />)}
            </ul>
        );
    } else if (children.length === 0) {
        content = <p className="workspaces-state">{normalizedFileQuery ? "Aucun fichier ne correspond à votre recherche." : "Ce dossier est vide."}</p>;
    } else {
        content = (
            <>
                {folders.length > 0 && (
                    <ul className="cloud-folders">
                        {folders.map((folder) => (
                            <li key={folder.id}>
                                <button type="button" className="cloud-folder" style={workspaceColors({ title: folder.name }, actualDisplayTheme)} onClick={() => { setFileQuery(""); setError(""); setPath((oldPath) => [...oldPath, folder.id]); }}>
                                    <FolderIcon className="cloud-folder-icon" />
                                    <span className="cloud-folder-name">{folder.name}</span>
                                    {folder.isLoaded && <span className="cloud-folder-count">{folder.children.length === 0 ? "Vide" : `${folder.children.length} élément${folder.children.length > 1 ? "s" : ""}`}</span>}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                {others.length > 0 && (
                    <div className="cloud-files">
                        {others.map((node) => node.type === "link"
                            ? (
                                <a key={node.id} className="cloud-link" href={safeUrl(node.url)} target="_blank" rel="noopener noreferrer">
                                    <span className="cloud-folder-name">{node.name.replace(/\.url$/i, "")}</span>
                                    <span className="cloud-folder-count">Lien externe</span>
                                </a>
                            )
                            : (
                                <div key={node.id} className="cloud-file">
                                    <button type="button" className="cloud-file-main" onClick={() => openFile(node)} title={isPreviewable(node) ? `Aperçu de ${node.name}` : `Télécharger ${node.name}`}>
                                        <DefaultFileIcon extension={node.file?.extension} className="cloud-file-icon" />
                                        <span className="cloud-file-text">
                                            <span className="cloud-folder-name">{node.name}</span>
                                            <span className="cloud-folder-count">{[formatSize(node.size), node.date?.slice(0, 10).split("-").reverse().join("/")].filter(Boolean).join(" · ")}</span>
                                        </span>
                                    </button>
                                    <button type="button" className="cloud-download" onClick={() => downloadCloudFile(node, workspace.id, fetchFile).catch(() => setNotice("Impossible de télécharger ce fichier."))} aria-label={`Télécharger ${node.name}`} title="Télécharger">
                                        <DownloadIcon className="cloud-download-icon" />
                                    </button>
                                </div>
                            ))}
                    </div>
                )}
            </>
        );
    }

    return (
        <section className="workspace-card cloud-explorer" aria-busy={loading}>
            <div className="workspace-card-top">
                <h4>Fichiers</h4>
                {!loading && !error && others.length > 0 && <span className="cloud-hint">Cliquez sur un fichier pour l'ouvrir</span>}
            </div>
            {(currentFolder?.children.length ?? 0) > 6 && (
                <TextInput
                    textType="search"
                    placeholder="Filtrer ce dossier"
                    className="cloud-search"
                    value={fileQuery}
                    onChange={(event) => setFileQuery(event.target.value)}
                />
            )}
            {breadcrumb.length > 1 && (
                <nav className="cloud-breadcrumb" aria-label="Chemin du dossier">
                    {breadcrumb.map((node, index) => (
                        <button
                            key={node.id}
                            type="button"
                            disabled={index === breadcrumb.length - 1}
                            onClick={() => { setFileQuery(""); setError(""); setPath((oldPath) => oldPath.slice(0, index)); }}
                        >
                            {index === 0 ? "Racine" : node.name}
                        </button>
                    ))}
                </nav>
            )}
            {notice && <p className="cloud-notice" role="alert" onClick={() => setNotice("")}>{notice}</p>}
            {content}
            {previewNode && <FilePreview node={previewNode} workspaceId={workspace.id} fetchFile={fetchFile} onClose={() => setPreviewNode(null)} />}
        </section>
    );
}

function WorkspaceDetails({ workspace, theme, fetchWorkspaceCloud, fetchFile }) {
    if (!workspace) {
        return (
            <div className="workspace-details empty">
                <FolderIcon className="workspace-empty-icon" />
                <p>Sélectionnez un espace de travail pour voir son contenu.</p>
            </div>
        );
    }

    return (
        <article className="workspace-details" style={workspaceColors(workspace, theme)}>
            <div className="workspace-details-body">
                {workspace.hasCloud && workspace.isMember
                    ? <CloudExplorer key={workspace.id} workspace={workspace} fetchWorkspaceCloud={fetchWorkspaceCloud} fetchFile={fetchFile} />
                    : <p className="workspaces-state">{workspace.isMember ? "Cet espace n'a pas de cloud." : "Vous n'êtes pas membre de cet espace : ses fichiers ne sont pas accessibles."}</p>}
            </div>
        </article>
    );
}

function WorkspaceInfo({ workspace, theme, isStreamerModeEnabled }) {
    if (!workspace) {
        return <p className="workspaces-state">Aucun espace sélectionné.</p>;
    }

    const author = isStreamerModeEnabled ? anonymizeTeacher(workspace.author) : workspace.author;
    const features = [
        workspace.hasCloud && "Cloud",
        workspace.hasDiscussion && "Discussion",
        workspace.hasAgenda && "Agenda",
    ].filter(Boolean);

    return (
        <div className="workspace-info" style={workspaceColors(workspace, theme)}>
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

export default function Workspaces({ isLoggedIn, activeAccount, accountType, fetchWorkspaces, fetchWorkspaceCloud, fetchFile }) {
    const { useUserSettings, actualDisplayTheme } = useContext(AppContext);
    const settings = useUserSettings();
    const [workspaces, setWorkspaces] = useState(() => workspacesCache.get(activeAccount) ?? []);
    const [selectedId, setSelectedId] = useState(() => {
        const saved = Number(sessionStorage.getItem(`edp-selected-workspace-${activeAccount}`));
        return Number.isFinite(saved) && saved > 0 ? saved : null;
    });

    useEffect(() => {
        if (selectedId) sessionStorage.setItem(`edp-selected-workspace-${activeAccount}`, String(selectedId));
    }, [selectedId, activeAccount]);
    const [loading, setLoading] = useState(() => !workspacesCache.has(activeAccount));
    const [error, setError] = useState("");
    const [filter, setFilter] = useState(FILTER_MEMBER);
    const [query, setQuery] = useState("");
    const [refreshRequest, setRefreshRequest] = useState(0);
    const fetchWorkspacesRef = useRef(fetchWorkspaces);
    fetchWorkspacesRef.current = fetchWorkspaces;

    const isStudentAccount = accountType === "E";

    useEffect(() => {
        if (!isLoggedIn || !isStudentAccount) return undefined;
        if (refreshRequest === 0 && workspacesCache.has(activeAccount)) {
            setWorkspaces(workspacesCache.get(activeAccount));
            setLoading(false);
            return undefined;
        }

        let active = true;
        const controller = new AbortController();
        setLoading(true);
        setError("");

        fetchWorkspacesRef.current(controller)
            .then((data) => {
                const normalized = data.map(normalizeWorkspace);
                workspacesCache.set(activeAccount, normalized);
                if (active) setWorkspaces(normalized);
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
                    <WindowsLayout direction="column">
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
                        <Window growthFactor={1.2} className="workspaces-info-window">
                            <WindowHeader>
                                <h2>Informations</h2>
                            </WindowHeader>
                            <WindowContent className="workspaces-info-container">
                                <WorkspaceInfo workspace={selectedWorkspace} theme={actualDisplayTheme} isStreamerModeEnabled={settings.get("isStreamerModeEnabled")} />
                            </WindowContent>
                        </Window>
                    </WindowsLayout>
                    <Window growthFactor={2.5} allowFullscreen={true} className="workspaces-details-window">
                        <WindowHeader>
                            <h2>{selectedWorkspace?.title ?? "Espace de travail"}</h2>
                        </WindowHeader>
                        <WindowContent className="workspaces-details-container">
                            <WorkspaceDetails workspace={selectedWorkspace} theme={actualDisplayTheme} isStreamerModeEnabled={settings.get("isStreamerModeEnabled")} fetchWorkspaceCloud={fetchWorkspaceCloud} fetchFile={fetchFile} />
                        </WindowContent>
                    </Window>
                </WindowsLayout>
            </WindowsContainer>
        </div>
    );
}
