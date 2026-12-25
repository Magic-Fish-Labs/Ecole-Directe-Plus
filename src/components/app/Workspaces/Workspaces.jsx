import { memo, useContext, useEffect, useMemo, useRef, useState } from "react";
import ContentLoader from "react-content-loader";

import { WindowsContainer, WindowsLayout, Window, WindowHeader, WindowContent } from "../../generic/Window";
import EncodedHTMLDiv from "../../generic/CustomDivs/EncodedHTMLDiv";
import TextInput from "../../generic/UserInputs/TextInput";
import SegmentedControl from "../../generic/UserInputs/SegmentedControl";
import Button from "../../generic/UserInputs/Button";
import FolderIcon from "../../graphics/FolderIcon";
import DefaultFileIcon from "../../graphics/file/DefaultFileIcon";
import DownloadIcon from "../../graphics/DownloadIcon";
import RefreshIcon from "../../graphics/RefreshIcon";
import Arrow from "../../graphics/Arrow";
import PopUp from "../../generic/PopUps/PopUp";
import { AppContext } from "../../../App";
import { anonymizeTeacher, removeAccents, textToHSL } from "../../../utils/utils";

import "./Workspaces.css";

const FILTER_MEMBER = "workspaces-member";
const FILTER_ALL = "workspaces-all";
const SORT_NAME = "cloud-sort-name";
const SORT_DATE = "cloud-sort-date";
const SORTS = [SORT_NAME, SORT_DATE];
const PAGE_SIZE = 100; // au-delà, les éléments s'affichent par paquets pour ne pas ralentir la page
const MAX_CACHED_FILES = 15;
const MAX_CACHED_BYTES = 40 * 1024 * 1024; // 40 Mo maximum gardés en mémoire
const PREVIEW_TYPES = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", txt: "text/plain;charset=utf-8" };

// Caches gardés entre deux visites de la page pour éviter de recharger ce qui l'a déjà été
const workspacesCache = new Map(); // compte -> liste des espaces
const cloudCache = new Map(); // espace -> arborescence du cloud déjà chargée
const fileCache = new Map(); // chemin du fichier -> Blob
const colorsCache = new Map(); // textToHSL calcule un sha256 : on évite de le refaire à chaque rendu
let cacheOwner = null;

// La déconnexion ne recharge pas la page : on vide les caches si un autre compte se connecte
function useCacheOwner(accountId) {
    if (accountId !== cacheOwner) {
        workspacesCache.clear();
        cloudCache.clear();
        fileCache.clear();
        pendingFiles.clear();
        cacheOwner = accountId;
    }
}

const pendingFiles = new Map(); // évite de télécharger deux fois un fichier demandé en même temps (aperçu + téléchargement)

function getCloudFile(fetchFile, fileId, workspaceId) {
    if (fileCache.has(fileId)) return Promise.resolve(fileCache.get(fileId));
    if (!pendingFiles.has(fileId)) {
        pendingFiles.set(fileId, fetchCloudBlob(fetchFile, fileId, workspaceId).finally(() => pendingFiles.delete(fileId)));
    }
    return pendingFiles.get(fileId);
}

async function fetchCloudBlob(fetchFile, fileId, workspaceId) {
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

async function downloadCloudFile(node, workspaceId, fetchFile) {
    const url = URL.createObjectURL(await getCloudFile(fetchFile, node.id, workspaceId));
    const link = Object.assign(document.createElement("a"), { href: url, download: node.name });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000); // révoquer trop tôt annule le téléchargement sur Safari/Firefox
}

const normalizeWorkspace = (workspace) => ({
    id: workspace.id,
    title: String(workspace.titre || "Espace sans titre").trim(),
    summary: workspace.resume || "",
    author: String(workspace.creePar || "").trim(),
    createdAt: workspace.creeLe || "",
    isMember: Boolean(workspace.estMembre),
    isPublic: Boolean(workspace.public),
    isOpen: Boolean(workspace.ouvert),
    hasCloud: Boolean(workspace.cloud),
    hasDiscussion: Boolean(workspace.discussion),
    hasAgenda: Boolean(workspace.agenda),
});

function colors(title, theme) {
    const key = `${theme}|${title}`;
    if (!colorsCache.has(key)) {
        const [h, s, l] = textToHSL(title);
        const hsl = theme === "dark" ? `${h}, ${s}%, ${l}%` : `${h}, ${s - 20}%, ${l - 42}%`;
        colorsCache.set(key, { "--workspace-main-color": `hsl(${hsl})`, "--workspace-bg-color": `hsla(${hsl}, .2)` });
    }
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

function formatSize(bytes) {
    if (!bytes) return "";
    const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 3);
    return `${(bytes / 1024 ** unit).toFixed(unit ? 1 : 0).replace(".", ",")} ${["o", "Ko", "Mo", "Go"][unit]}`;
}

const accessLabel = (workspace) => workspace.isMember ? "Membre" : workspace.isOpen ? "Ouvert" : "Fermé";
const { compare: compareNames } = new Intl.Collator("fr", { numeric: true }); // "TP2" avant "TP10"
const matches = (text, query) => removeAccents(text.toLowerCase()).includes(query);
const isPreviewable = (node) => Boolean(PREVIEW_TYPES[node.file?.extension?.toLowerCase()]);
const updateNode = (node, id, newNode) => node.id === id ? newNode : { ...node, children: node.children.map((child) => updateNode(child, id, newNode)) };

function findNode(node, id) {
    if (!node || node.id === id) return node;
    for (const child of node.children) {
        const found = findNode(child, id);
        if (found) return found;
    }
    return null;
}

// Lance une requête annulable et ignore sa réponse si le composant a changé entre-temps
function useCancellableFetch(run, deps) {
    useEffect(() => {
        const controller = new AbortController();
        run(controller, () => !controller.signal.aborted);
        return () => controller.abort();
    }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

const WorkspaceRow = memo(function WorkspaceRow({ workspace, selected, onSelect, theme }) {
    return (
        <li>
            <button type="button" aria-pressed={selected} style={colors(workspace.title, theme)} onClick={() => onSelect(workspace.id)}
                className={`workspace-row${selected ? " selected" : ""}${workspace.isMember ? "" : " not-member"}`}>
                <span className="workspace-row-icon"><FolderIcon /></span>
                <span className="workspace-row-title">{workspace.title}</span>
                <span className="workspace-row-tag">{accessLabel(workspace)}</span>
            </button>
        </li>
    );
});

function FilePreview({ nodes, node, onNavigate, onDownload, workspaceId, fetchFile, onClose }) {
    const [url, setUrl] = useState(null);
    const [error, setError] = useState(false);
    const mimeType = PREVIEW_TYPES[node.file.extension.toLowerCase()];
    const index = nodes.findIndex((other) => other.id === node.id);
    const previous = nodes[index - 1];
    const next = nodes[index + 1];

    useEffect(() => {
        const handleKeyDown = (event) => {
            if (event.ctrlKey || event.altKey || event.metaKey) return;
            const target = { ArrowLeft: previous, ArrowRight: next }[event.key];
            if (target) onNavigate(target);
        };
        document.addEventListener("keydown", handleKeyDown);
        return () => document.removeEventListener("keydown", handleKeyDown);
    }, [previous, next, onNavigate]);

    useEffect(() => {
        let objectUrl = null;
        let active = true;
        setUrl(null);
        setError(false);
        getCloudFile(fetchFile, node.id, workspaceId)
            .then((blob) => {
                if (!active) return;
                objectUrl = URL.createObjectURL(new Blob([blob], { type: mimeType }));
                setUrl(objectUrl);
            })
            .catch(() => active && setError(true));
        return () => {
            active = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [node.id]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <PopUp className="cloud-preview-pop-up" onClose={onClose}>
            <div className="cloud-preview">
                <div className="cloud-preview-header">
                    <h3>{node.name}</h3>
                    {nodes.length > 1 && (
                        <div className="cloud-preview-navigation">
                            <button type="button" disabled={!previous} onClick={() => onNavigate(previous)} aria-label="Fichier précédent" title="Fichier précédent (←)"><Arrow className="cloud-preview-previous" /></button>
                            <span>{index + 1} / {nodes.length}</span>
                            <button type="button" disabled={!next} onClick={() => onNavigate(next)} aria-label="Fichier suivant" title="Fichier suivant (→)"><Arrow className="cloud-preview-next" /></button>
                        </div>
                    )}
                    <Button onClick={() => onDownload(node)}>Télécharger</Button>
                </div>
                <div className="cloud-preview-content">
                    {error ? <p className="workspaces-state">Impossible d'afficher ce fichier.</p>
                        : !url ? <p className="workspaces-state">Chargement de l'aperçu…</p>
                            : mimeType.startsWith("image/") ? <img src={url} alt={node.name} /> : <iframe src={url} title={node.name} />}
                </div>
            </div>
        </PopUp>
    );
}

function CloudFile({ node, onOpen, onDownload, downloading }) {
    if (node.type === "link") {
        return (
            <a className="cloud-link" href={safeUrl(node.url)} target="_blank" rel="noopener noreferrer">
                <span className="cloud-folder-name">{node.name.replace(/\.url$/i, "")}</span>
                <span className="cloud-folder-count">Lien externe</span>
            </a>
        );
    }
    const details = [formatSize(node.size), node.date?.slice(0, 10).split("-").reverse().join("/")].filter(Boolean).join(" · ");
    return (
        <div className="cloud-file">
            <button type="button" className="cloud-file-main" onClick={() => onOpen(node)} title={`${isPreviewable(node) ? "Aperçu de" : "Télécharger"} ${node.name}`}>
                <DefaultFileIcon extension={node.file?.extension} className="cloud-file-icon" />
                <span className="cloud-file-text">
                    <span className="cloud-folder-name">{node.name}</span>
                    <span className="cloud-folder-count">{details}</span>
                </span>
            </button>
            <button type="button" className={`cloud-download${downloading ? " busy" : ""}`} disabled={downloading} onClick={() => onDownload(node)} aria-label={`Télécharger ${node.name}`} title={downloading ? "Téléchargement…" : "Télécharger"}>
                <DownloadIcon className="cloud-download-icon" />
            </button>
        </div>
    );
}

function CloudExplorer({ workspace, fetchWorkspaceCloud, fetchFile }) {
    const { actualDisplayTheme } = useContext(AppContext);
    const [root, setRoot] = useState(() => cloudCache.get(workspace.id) ?? null);
    const [path, setPath] = useState([]);
    const [loading, setLoading] = useState(() => !cloudCache.has(workspace.id));
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [retry, setRetry] = useState(0);
    const [previewNode, setPreviewNode] = useState(null);
    const [fileQuery, setFileQuery] = useState("");
    const [sort, setSort] = useState(SORT_NAME);
    const [limit, setLimit] = useState(PAGE_SIZE);
    const [downloadingId, setDownloadingId] = useState(null);
    const fetchRef = useRef(fetchWorkspaceCloud);
    fetchRef.current = fetchWorkspaceCloud;

    const currentFolder = findNode(root, path[path.length - 1] ?? root?.id);
    const inSubfolder = path.length > 0;

    useEffect(() => {
        if (root) cloudCache.set(workspace.id, root);
    }, [root, workspace.id]);

    const load = (controller, isActive, folderId, onLoaded, fallbackError) => {
        setLoading(true);
        setError("");
        fetchRef.current(workspace.id, folderId, controller)
            .then((node) => isActive() && node && onLoaded(node))
            .catch((fetchError) => isActive() && fetchError?.name !== "AbortError" && setError(fetchError?.message || fallbackError))
            .finally(() => isActive() && setLoading(false));
    };

    useCancellableFetch((controller, isActive) => {
        // "Réessayer" dans un sous-dossier recharge ce dossier, pas toute l'arborescence
        if (cloudCache.has(workspace.id) && (retry === 0 || inSubfolder)) return;
        load(controller, isActive, "", (node) => { setRoot(node); setPath([]); }, "Impossible de charger les fichiers.");
    }, [workspace.id, retry]);

    useCancellableFetch((controller, isActive) => {
        if (!currentFolder || currentFolder.isLoaded || currentFolder.id === root?.id) return;
        // EcoleDirecte attend un chemin relatif à la racine de l'espace (sinon le préfixe est dupliqué)
        const relativeId = currentFolder.id.startsWith(root.id) ? currentFolder.id.slice(root.id.length) : currentFolder.id;
        load(controller, isActive, relativeId, (node) => {
            const loaded = findNode(node, currentFolder.id) ?? node;
            setRoot((oldRoot) => updateNode(oldRoot, currentFolder.id, { ...loaded, id: currentFolder.id, name: currentFolder.name, isLoaded: true }));
        }, "Impossible d'ouvrir ce dossier.");
    }, [currentFolder?.id, currentFolder?.isLoaded, retry]);

    const goTo = (newPath) => { setFileQuery(""); setError(""); setNotice(""); setLimit(PAGE_SIZE); setPath(newPath); };
    const refresh = () => {
        fileCache.clear(); // un fichier a pu être remplacé par un autre du même nom
        if (inSubfolder) setRoot(updateNode(root, currentFolder.id, { ...currentFolder, isLoaded: false }));
        else setRetry((value) => value + 1);
    };
    const download = (node) => {
        setNotice("");
        setDownloadingId(node.id);
        downloadCloudFile(node, workspace.id, fetchFile)
            .catch(() => setNotice(`Impossible de télécharger « ${node.name} ».`))
            .finally(() => setDownloadingId((id) => id === node.id ? null : id));
    };
    const open = (node) => isPreviewable(node) ? setPreviewNode(node) : download(node);

    const breadcrumb = [root, ...path.map((id) => findNode(root, id))].filter(Boolean);
    const query = removeAccents(fileQuery.trim().toLowerCase());
    const children = useMemo(() => (currentFolder?.children ?? [])
        .filter((node) => !query || matches(node.name, query))
        .sort((a, b) => (Number(b.type === "folder") - Number(a.type === "folder"))
            || (sort === SORT_DATE && (b.date ?? "").localeCompare(a.date ?? ""))
            || compareNames(a.name, b.name)), [currentFolder, query, sort]);
    const visibleChildren = children.slice(0, limit);
    const folders = visibleChildren.filter((node) => node.type === "folder");
    const others = visibleChildren.filter((node) => node.type !== "folder");

    let content;
    if (error) {
        content = <div className="workspaces-state"><p>{error}</p><Button onClick={() => setRetry((value) => value + 1)}>Réessayer</Button></div>;
    } else if (loading && !currentFolder?.children.length) {
        content = <ul className="cloud-folders" aria-label="Chargement des fichiers">{Array.from({ length: 6 }, (_, index) => <li key={index} className="cloud-folder cloud-skeleton" />)}</ul>;
    } else if (children.length === 0) {
        content = <p className="workspaces-state">{query ? "Aucun fichier ne correspond à votre recherche." : "Ce dossier est vide."}</p>;
    } else {
        content = (
            <>
                {folders.length > 0 && (
                    <ul className="cloud-folders">
                        {folders.map((folder) => (
                            <li key={folder.id}>
                                <button type="button" className="cloud-folder" style={colors(folder.name, actualDisplayTheme)} onClick={() => goTo([...path, folder.id])}>
                                    <FolderIcon className="cloud-folder-icon" />
                                    <span className="cloud-folder-name" title={folder.name}>{folder.name}</span>
                                    {folder.isLoaded && <span className="cloud-folder-count">{folder.children.length === 0 ? "Vide" : `${folder.children.length} élément${folder.children.length > 1 ? "s" : ""}`}</span>}
                                </button>
                            </li>
                        ))}
                    </ul>
                )}
                {others.length > 0 && <div className="cloud-files">{others.map((node) => <CloudFile key={node.id} node={node} onOpen={open} onDownload={download} downloading={downloadingId === node.id} />)}</div>}
                {children.length > limit && <Button className="cloud-more" onClick={() => setLimit(limit + PAGE_SIZE)}>Voir plus ({children.length - limit} restants)</Button>}
            </>
        );
    }

    return (
        <section className="workspace-card cloud-explorer" aria-busy={loading}>
            <div className="workspace-card-top">
                <h4>Fichiers</h4>
                {!error && (currentFolder?.children.length ?? 0) > 1 && (
                    <SegmentedControl fieldsetName="cloud-sort" className="cloud-sort" segments={SORTS} displayedSegments={["Nom", "Récents"]} selected={sort} onChange={setSort} />
                )}
                <button type="button" className={`cloud-refresh${loading ? " busy" : ""}`} disabled={loading} onClick={refresh} aria-label="Actualiser ce dossier" title="Actualiser">
                    <RefreshIcon />
                </button>
            </div>
            {(currentFolder?.children.length ?? 0) > 6 && (
                <TextInput textType="search" placeholder="Filtrer ce dossier" className="cloud-search" value={fileQuery} onChange={(event) => { setFileQuery(event.target.value); setLimit(PAGE_SIZE); }} />
            )}
            {breadcrumb.length > 1 && (
                <nav className="cloud-breadcrumb" aria-label="Chemin du dossier">
                    {breadcrumb.map((node, index) => (
                        <button key={node.id} type="button" disabled={index === breadcrumb.length - 1} onClick={() => goTo(path.slice(0, index))}>
                            {index === 0 ? "Racine" : node.name}
                        </button>
                    ))}
                </nav>
            )}
            {notice && <p className="cloud-notice" role="alert" onClick={() => setNotice("")}>{notice}</p>}
            {content}
            {previewNode && <FilePreview nodes={others.filter(isPreviewable)} node={previewNode} onNavigate={setPreviewNode} onDownload={download} workspaceId={workspace.id} fetchFile={fetchFile} onClose={() => setPreviewNode(null)} />}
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
        <article className="workspace-details" style={colors(workspace.title, theme)}>
            <div className="workspace-details-body">
                {workspace.hasCloud && workspace.isMember
                    ? <CloudExplorer key={workspace.id} workspace={workspace} fetchWorkspaceCloud={fetchWorkspaceCloud} fetchFile={fetchFile} />
                    : <p className="workspaces-state">{workspace.isMember ? "Cet espace n'a pas de cloud." : "Vous n'êtes pas membre de cet espace : ses fichiers ne sont pas accessibles."}</p>}
            </div>
        </article>
    );
}

function InfoItem({ label, value, extra }) {
    return (
        <li>
            <span className="workspace-info-label">{label}</span>
            <span className="workspace-info-value">{value}</span>
            {extra !== undefined && <span className="workspace-info-extra">{extra}</span>}
        </li>
    );
}

function WorkspaceInfo({ workspace, theme, isStreamerModeEnabled }) {
    if (!workspace) return <p className="workspaces-state">Aucun espace sélectionné.</p>;
    const author = isStreamerModeEnabled ? anonymizeTeacher(workspace.author) : workspace.author;
    const [createdDate, createdTime = ""] = workspace.createdAt.split(" à ");
    const tools = [workspace.hasCloud && "Cloud", workspace.hasDiscussion && "Discussion", workspace.hasAgenda && "Agenda"].filter(Boolean);

    return (
        <div className="workspace-info" style={colors(workspace.title, theme)}>
            <ul className="workspace-info-list">
                {author && <InfoItem label="Créé par" value={author} />}
                {workspace.createdAt && <InfoItem label="Créé le" value={createdDate} extra={createdTime} />}
                {tools.length > 0 && <InfoItem label="Outils" value={tools.join(", ")} />}
                <InfoItem label="Accès" value={accessLabel(workspace)} extra={workspace.isPublic ? "Public" : "Privé"} />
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
            <ContentLoader animate={animate} speed={1} style={{ width: "70%", height: "18px" }}
                backgroundColor={theme === "dark" ? "#63638c" : "#9d9dbd"} foregroundColor={theme === "dark" ? "#7e7eb2" : "#bcbce3"}>
                <rect x="0" y="0" rx="5" ry="5" width="100%" height="100%" />
            </ContentLoader>
        </li>
    );
}

export default function Workspaces({ isLoggedIn, activeAccount, accountType, accountId, fetchWorkspaces, fetchWorkspaceCloud, fetchFile }) {
    useCacheOwner(accountId);
    const { useUserSettings, actualDisplayTheme, isTabletLayout } = useContext(AppContext);
    const settings = useUserSettings();
    const storageKey = `edp-selected-workspace-${accountId}`;
    const [workspaces, setWorkspaces] = useState(() => workspacesCache.get(activeAccount) ?? []);
    const [selectedId, setSelectedId] = useState(() => Number(sessionStorage.getItem(storageKey)) || null);
    const [loading, setLoading] = useState(() => !workspacesCache.has(activeAccount));
    const [error, setError] = useState("");
    const [filter, setFilter] = useState(FILTER_MEMBER);
    const [query, setQuery] = useState("");
    const [refreshRequest, setRefreshRequest] = useState(0);
    const fetchRef = useRef(fetchWorkspaces);
    fetchRef.current = fetchWorkspaces;
    const isStudentAccount = accountType === "E";

    useEffect(() => {
        document.title = "Espaces de travail • Ecole Directe Plus";
    }, []);

    useEffect(() => {
        if (selectedId) sessionStorage.setItem(storageKey, String(selectedId));
    }, [selectedId, storageKey]);

    useCancellableFetch((controller, isActive) => {
        if (!isLoggedIn || !isStudentAccount) return;
        if (refreshRequest === 0 && workspacesCache.has(activeAccount)) {
            setWorkspaces(workspacesCache.get(activeAccount));
            setLoading(false);
            return;
        }
        setLoading(true);
        setError("");
        fetchRef.current(controller)
            .then((data) => {
                const normalized = data.map(normalizeWorkspace);
                workspacesCache.set(activeAccount, normalized);
                if (isActive()) setWorkspaces(normalized);
            })
            .catch((fetchError) => isActive() && fetchError?.name !== "AbortError" && setError(fetchError?.message || "Impossible de charger les espaces de travail."))
            .finally(() => isActive() && setLoading(false));
    }, [isLoggedIn, isStudentAccount, activeAccount, refreshRequest]);

    const memberCount = workspaces.filter((workspace) => workspace.isMember).length;
    const visibleWorkspaces = useMemo(() => {
        const normalizedQuery = removeAccents(query.trim().toLowerCase());
        return workspaces
            .filter((workspace) => (filter === FILTER_ALL || workspace.isMember)
                && (!normalizedQuery || matches(workspace.title, normalizedQuery) || matches(workspace.author, normalizedQuery)))
            .sort((a, b) => (Number(b.isMember) - Number(a.isMember)) || a.title.localeCompare(b.title, "fr"));
    }, [workspaces, filter, query]);

    // Pendant le chargement la liste est vide : ne pas effacer l'espace mémorisé
    useEffect(() => {
        if (!loading && !visibleWorkspaces.some((workspace) => workspace.id === selectedId)) {
            setSelectedId(visibleWorkspaces[0]?.id ?? null);
        }
    }, [loading, visibleWorkspaces, selectedId]);

    const selectedWorkspace = workspaces.find((workspace) => workspace.id === selectedId) ?? null;

    let list;
    if (!isStudentAccount) {
        list = <p className="workspaces-state">Les espaces de travail ne sont disponibles que pour les comptes élèves pour le moment.</p>;
    } else if (loading) {
        list = (
            <ul className="workspaces-list" aria-label="Chargement des espaces de travail">
                {Array.from({ length: 4 }, (_, index) => <WorkspaceSkeleton key={index} animate={settings.get("displayMode") === "quality"} theme={actualDisplayTheme} />)}
            </ul>
        );
    } else if (error) {
        list = <div className="workspaces-state"><p>{error}</p><Button onClick={() => setRefreshRequest((value) => value + 1)}>Réessayer</Button></div>;
    } else if (visibleWorkspaces.length === 0) {
        list = (
            <p className="workspaces-state">
                {query.trim() ? "Aucun espace ne correspond à votre recherche."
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

    // Sur mobile les fenêtres s'empilent : les fichiers passent avant les informations
    const infoWindow = (
        <Window growthFactor={1.2} className="workspaces-info-window">
            <WindowHeader><h2>Informations</h2></WindowHeader>
            <WindowContent className="workspaces-info-container">
                <WorkspaceInfo workspace={selectedWorkspace} theme={actualDisplayTheme} isStreamerModeEnabled={settings.get("isStreamerModeEnabled")} />
            </WindowContent>
        </Window>
    );

    return (
        <div id="workspaces-page">
            <WindowsContainer name="workspaces">
                <WindowsLayout direction="row" ultimateContainer={true}>
                    <WindowsLayout direction="column">
                        <Window className="workspaces-list-window">
                            <WindowHeader><h2>Mes espaces</h2></WindowHeader>
                            <WindowContent className="workspaces-list-container">
                                {isStudentAccount && (
                                    <>
                                        <SegmentedControl fieldsetName="workspaces-filter" className="workspaces-filter" segments={[FILTER_MEMBER, FILTER_ALL]}
                                            displayedSegments={[`Membre (${memberCount})`, `Tous (${workspaces.length})`]} selected={filter} onChange={setFilter} />
                                        <TextInput textType="search" placeholder="Rechercher" className="workspaces-search" value={query} onChange={(event) => setQuery(event.target.value)} />
                                    </>
                                )}
                                {list}
                            </WindowContent>
                        </Window>
                        {!isTabletLayout && infoWindow}
                    </WindowsLayout>
                    <Window growthFactor={2.5} allowFullscreen={true} className="workspaces-details-window">
                        <WindowHeader><h2>{selectedWorkspace?.title ?? "Espace de travail"}</h2></WindowHeader>
                        <WindowContent className="workspaces-details-container">
                            <WorkspaceDetails workspace={selectedWorkspace} theme={actualDisplayTheme} fetchWorkspaceCloud={fetchWorkspaceCloud} fetchFile={fetchFile} />
                        </WindowContent>
                    </Window>
                    {isTabletLayout && infoWindow}
                </WindowsLayout>
            </WindowsContainer>
        </div>
    );
}
