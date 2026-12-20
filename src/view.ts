import { SidebarUpdates, type SidebarPart } from "./runtime/sidebar-updates";
import { LiveMarkdown } from "./live-markdown";
import { ItemView, WorkspaceLeaf, Notice, MarkdownRenderer, Component, Platform } from "obsidian";
import type { SidebarOwner } from "./view-owner";
import { SessionPicker } from "./session-picker";
import type { AnswerQuote, ContextSnapshot } from "./prompt";
import { answer_quote, answer_status, bind_answer_blocks, quote_blocks } from "./quote";
import { followup_summary } from "./followup";
import { attach_followup_comparison } from "./followup-comparison-modal";
import { ExplanationActionBar, explanation_draft, type ExplanationAction } from "./explanation-actions";
import type { ChatMessage } from "./history";
import { sidebar_panel, reveal_sidebar_panel, type SidebarPanel } from "./sidebar-layout";
import { sidebar_appearance } from "./sidebar-appearance";
import { SidebarContextPanel } from "./sidebar-context-panel";
import { display_spot, watch_spot } from "./pdf/spot-view";
import { observe_sidebar_footer } from "./sidebar-footer";
import { selected_model, run_speed, speed_options, speed_label, tier_label, context_usage, type RunSpeed } from "./controls";
import { structured_task, question_label } from "./edit/presentation";
import { safe_math_markdown } from "./edit/safe-markdown";
import { pdf_preview, PdfPageModal } from "./pdf/panel";
import { render_edit } from "./edit/panel";
import { edit_scope } from "./edit/options";
import { ComposerActions, type ComposeAction } from "./edit/composer";
import { MessageList, type MessageNode } from "./message-list";
import { make_pair, excerpt, validate_pair, without_candidate_file } from "./paired-reading";
import { reading_candidates } from "./paired-candidates";
import { preview_pair, render_pair_result, confirm_cached_excerpt } from "./paired-view";
import { SelectionPreview, selection_in_source, explanation_preview } from "./selection-preview";
import { accessible_name, error_text } from "./ui-helpers";
import { HistoryWindow } from "./history-window";
import { close_focus } from "./interactive/focus-view";
import { recheck_read } from "./interactive/reading-link";
import { answer_sources, open_source, source_path, render_sources } from "./sources";
import { reading_details, type PageDraft } from "./reading-log-view";
import { bind_pdf_pages } from "./interactive/pdf-reading";
import { bind_math_navigation, math_navigation } from "./interactive/math-navigation";
import { bind_sidebar_links, SidebarLinkPreview } from "./sidebar-link-preview";
import { interactive_output } from "./interactive/protocol";
import { render_interactive } from "./interactive/panel";
import { interactive_contexts } from "./interactive/context";
import { reading_plan } from "./interactive/reading-plan";
import { reader_verdict } from "./interactive/reader-step";
import { proof_actions, selected_proof } from "./interactive/proof-source";
import { followup_index, operation_label } from "./history-view-state";
import { HistoryRenderState } from "./history-render-state";
import { EditViewState } from "./edit-view-state";
import { render_sync_conflicts } from "./conflict-view";
import { ComposerDraftStore, type ComposerDraft, type ComposerMaterial } from "./composer-draft";
import { resolve_material, context_completeness, type CapturedMaterial } from "./composer-material";
import { locate_answer_blocks, inherited_quote_session, capture_reading_block, locate_reading_block } from "./quote-location";
import { render_input_ledger } from "./input-ledger-view";
import { render_backend_result } from "./backend-result-view";
import { message_label } from "./history-ledger";
import { ReadingNavigation, type ReadingPosition, type ReadingTicket } from "./reading-navigation";

const ViewType = "codex-sidebar-view";
const ExplainPrompt = "请解释选中的内容. 说明符号、所需前置知识和关键推导, 保留原来的数学符号, 用中文回答.";
const ProofPrompt = "请检查选中的证明或推导. 逐项核对假设、量词、适用定理和每个非平凡步骤, 指出具体缺口与最小修正. 不擅自重写原证明, 用中文回答.";

export class CodexView extends ItemView
{
	private NoteSessionBind!: HTMLButtonElement;
	private ConflictsElement!: HTMLElement;
	private ConflictsKey = "";
	private ConflictBodies = new WeakMap<object, string>();
	private DisplayedConflicts: NonNullable<SidebarOwner["State"]["Sync"]>["Conflicts"] = [];
	private SessionOptionsSource: unknown;
	private SessionOptionsCount = -1;
	private SessionLabels = new Map<string,string>();
	private SessionRevision = 0;
	private ContextValue: unknown;
	private ContextQuoteValue: unknown;
	private QuoteValue: unknown;
	private QuoteCommitted = false;
	private DraftStore: ComposerDraftStore | null = null;
	private ComposerInputVersion = 0;
	private SendingDraft: ComposerDraft | null = null;
	private HeldDrafts: ComposerDraft[] = [];
	private DraftRevision = 0;
	private DraftMaterial: ComposerMaterial = { Context: null, Quote: null };
	private DraftRestore = false;
	private DraftError = "";
	private DraftBlocked = false;
	private DraftStatus!: HTMLElement;
	private SkillHelp?: HTMLElement;
	private ReconnectButton?: HTMLButtonElement;
	private DraftStatusKey = "";
	private Attachment: CapturedMaterial | null = null;
	private ConnectionRow!: HTMLElement;
	private ConnectionSelect!: HTMLSelectElement;
	private ConnectionLabel!: HTMLElement;
	private ChoosingConnection = false;
	private NavigationSummary: HTMLElement | null = null;
	private NavigationKind: HTMLElement | null = null;
	private ConnectionLight?: HTMLElement;
	private ConnectionHealth?: HTMLElement;
	private CheckButton?: HTMLButtonElement;
	private ComposePanel: SidebarPanel | null = null;
	private ContextPanel: SidebarContextPanel | null = null;
	private PdfBoxButton!: HTMLButtonElement;
	private BookButton!: HTMLButtonElement;
	private OptionsSummary: HTMLElement | null = null;
	private StatusElement!: HTMLElement;
	private ContextElement!: HTMLElement;
	private ContextKey = "";
	private FocusOwner = "";
	private ContextOwner = "";
	private SelectionPreview!: SelectionPreview;
	private CompletionElement!: HTMLElement;
	private MessagesElement!: HTMLElement;
	private Input!: HTMLTextAreaElement;
	private QuoteElement!: HTMLDetailsElement;
	private SelectedAnswer: AnswerQuote | null = null;
	private ExplanationBar: ExplanationActionBar | null = null;
	private ComposeActions!: ComposerActions;
	private SessionsElement!: HTMLSelectElement;
	private Picker?: SessionPicker;
	private DeleteSessionButton!: HTMLButtonElement;
	private ModelElement!: HTMLSelectElement;
	private EffortElement!: HTMLSelectElement;
	private SpeedElement!: HTMLSelectElement;
	private SpeedLabel!: HTMLLabelElement;
	private UsageToggle!: HTMLInputElement;
	private CompletionToggle!: HTMLInputElement;
	private UsageElement!: HTMLElement;
	private CatalogElement!: HTMLElement;
	private ActivityElement!: HTMLElement;
	private ActivityLabel!: HTMLElement;
	private ActivityTimer: ReturnType<typeof setInterval> | null = null;
	private MessageList: MessageList | null = null;
	private HistoryWindow = new HistoryWindow();
	private LinkPreview: SidebarLinkPreview;
	private HistoryStates = new Map<string, HistoryRenderState>();
	private EditState = new EditViewState();
	private RenderSession = "";
	private RenderStatus = "";
	private RenderActivity = "";
	private RedrawAfterPaint = false;
	private WasBusy = false;
	private RenderTimer: ReturnType<typeof setTimeout> | null = null;
	private LastRendered = "";
	private Rendering = false;
	private RenderingDone: Promise<void> = Promise.resolve();
	private ReadingNavigation = new ReadingNavigation();
	private ActiveNavigation: ReadingTicket | null = null;
	private PendingSaveKeys = new Map<string, { Text: string; Status: string; Revision: number }>();
	private NextPendingSaveKey = 0;
	private LedgerKeys = new WeakMap<object, number>();
	private NextLedgerKey = 0;
	private MountedReading: { Context: string; Scope: string; Window: ReturnType<HistoryWindow["snapshot"]> } | null = null;
	private Opened = false;
	private ReleaseFooter: (() => void) | null = null;
	private Version = 0;
	private EditingId = "";
	private EditingSession = "";
	private EditText = "";

	constructor(Leaf: WorkspaceLeaf, private Owner: SidebarOwner)
	{
		super(Leaf);
		this.LinkPreview = new SidebarLinkPreview(this.app);
	}

	getViewType(): string
	{
		return ViewType;
	}

	getDisplayText(): string
	{
		return "Codex";
	}

	getIcon(): string
	{
		return "bot";
	}

	async onOpen(): Promise<void>
	{
		const PreviousText = this.Input?.value ?? "", PreviousKey = this.DraftStore?.Key;
		if(this.Opened) { this.save_draft(); }
		this.DraftStore = null; this.DraftRevision = 0; this.DraftStatusKey = "";
		this.Opened = true;
		const Root = this.contentEl;
		this.ContextPanel?.hide();
		Root.empty();
		this.ConflictsKey = "";
		this.SessionOptionsSource = undefined; this.ContextValue = undefined; this.QuoteValue = undefined;
		Root.addClass("codex-sidebar");
		this.ReleaseFooter?.();
		this.ReleaseFooter = observe_sidebar_footer(Root);
		const Mobile = Platform.isMobile || Root.ownerDocument.body.classList.contains("is-mobile");
		const Panel = (Parent: HTMLElement, ClassName: string, Label: string) => sidebar_panel(Parent, ClassName, Label, Mobile, { Storage: localStorage, Key: `codex-sidebar-folds:v1:${this.app.vault.getName()}:${ClassName}` });
		const Toolbar = Root.createDiv({ cls: "codex-toolbar" });
		const Navigation = Panel(Toolbar, "codex-navigation", "会话与连接");
		const Summary = Navigation.Summary!;
		Summary.empty();
		const Title = Summary.createSpan({cls:"codex-navigation-title"});
		this.NavigationKind = Title.createSpan({cls:"codex-navigation-kind"});
		this.NavigationSummary = Title.createSpan();
		this.ConnectionLight = Summary.createSpan({cls:"codex-connection-light"});
		const Header = Navigation.Body.createDiv({ cls: "codex-header" });
		const New=this.button(Header, "新会话", () => void this.Owner.choose_session());
		this.CheckButton = this.button(Header, "环境检查", () => void this.Owner.diagnose_environment());
		this.ReconnectButton = this.button(Header, "手动重连", () => void this.Owner.reconnect());
		this.ConnectionRow = Navigation.Body.createDiv({ cls: "codex-connection-picker" });
		const ConnectionCaption = this.ConnectionRow.createEl("label", { text: "连接", attr: { id: `codex-connection-${crypto.randomUUID()}` } });
		this.ConnectionSelect = this.ConnectionRow.createEl("select", { cls: "codex-sessions", attr: { "aria-labelledby": ConnectionCaption.id } });
		this.ConnectionLabel = this.ConnectionRow.createDiv({ cls: "codex-message-context" });
		this.ConnectionSelect.addEventListener("change", () => void this.choose_connection(this.ConnectionSelect.value));
		this.ConnectionHealth = Navigation.Body.createDiv({cls:"codex-connection-health"});
		this.Picker = new SessionPicker(Navigation.Body,this.Owner,Navigation.Details);
		this.SessionsElement = this.Picker.Select;
		const SessionRow = Navigation.Body.createDiv({ cls: "codex-session-row codex-session-actions" });
		this.NoteSessionBind = this.button(SessionRow, "绑定当前笔记", async () =>
		{
			try { await this.Owner.bind_note_session(); } catch(ErrorValue) { this.Owner.NoteSessionError = error_text(ErrorValue); this.Owner.refresh(); new Notice(error_text(ErrorValue)); }
		});
		this.DeleteSessionButton = this.button(SessionRow, "删除会话", () => this.Owner.open_delete_session());
		this.DeleteSessionButton.addClass("codex-session-delete");
		this.ConflictsElement = Navigation.Body.createDiv({ cls: "codex-sync-conflicts" });
		this.StatusElement = Root.createDiv({ cls: "codex-status" });
		this.SelectionPreview = new SelectionPreview(Root, () => this.clear_material());
		this.CompletionElement = Root.createDiv({ cls: "codex-completion-proposal" });
		const Reading = Root.createDiv({ cls: "codex-reading-area" });
		const ContextPanel = new SidebarContextPanel(Toolbar, Reading, Signal=>watch_spot(this.ContextElement,this.Owner.Capture,Signal));
		this.ContextPanel = ContextPanel;
		this.ContextElement = ContextPanel.Body.createDiv({ cls: "codex-context" });
		const ContextBar = ContextPanel.Body.createDiv({ cls: "codex-context-actions" });
		this.button(ContextBar, "捕获当前位置", () => void this.Owner.capture_current());
		const Leave = (Action: () => void) => () => { ContextPanel.hide(true); Action(); };
		this.button(ContextBar, "选择 PDF 页", Leave(() => this.Owner.open_pdf()));
		this.PdfBoxButton = this.button(ContextBar, "框选到 Codex", Leave(() => this.Owner.open_pdf_box()));
		this.BookButton = this.button(ContextBar, "教材索引", Leave(() => this.Owner.open_textbook()));
		this.PdfBoxButton.hidden = !this.Owner.can_capture_pdf_box();
		const Questions = ContextPanel.Body.createDiv({ cls: "codex-context-actions codex-context-questions" });
		this.button(Questions, "解释选区", Leave(() => void this.Owner.ask_selection(ExplainPrompt)));
		this.button(Questions, "检查证明", Leave(() => void this.Owner.ask_selection(ProofPrompt)));
		this.button(Questions, "核验推导", Leave(() => {
			const Material=this.current_material(),Source=Material.Quote??Material.Context;
			const Text=Source&&!Source.SelectedTruncated?Source.SelectedText:"";
			this.Owner.open_proof(Text,Text?"已选文字 · 请核对公式":"推导内容");
		}));
		this.button(Questions, "核验一步", Leave(() => {
			const Material=this.current_material();
			const Source=Material.Quote??Material.Context;
			const Text=Source&&!Source.SelectedTruncated?Source.SelectedText:"";
			this.Owner.open_check(Text && Text.length<=320?Text:"");
		}));
		this.MessagesElement = Reading.createDiv({ cls: "codex-messages", attr: { role: "log" } });
		accessible_name(this.MessagesElement, "Codex 对话");
		this.ActivityElement = Root.createDiv({ cls: "codex-activity", attr: { role: "status", "aria-live": "polite" } });
		this.ActivityElement.createSpan({ cls: "codex-spinner", attr: { "aria-hidden": "true" } });
		this.ActivityLabel = this.ActivityElement.createSpan();
		const Composer = Root.createDiv({ cls: "codex-composer" });
		this.QuoteElement = Composer.createEl("details", { cls: "codex-answer-quote" });
		const OptionsPanel = Panel(Toolbar, "codex-options", "模型与选项");
		this.OptionsSummary = OptionsPanel.Summary;
		const Controls = OptionsPanel.Body.createDiv({ cls: "codex-controls" });
		const ModelLabel = Controls.createEl("label");
		ModelLabel.createSpan({ text: "模型" });
		this.ModelElement = ModelLabel.createEl("select");
		const EffortLabel = Controls.createEl("label");
		EffortLabel.createSpan({ text: "思考档次" });
		this.EffortElement = EffortLabel.createEl("select");
		this.SpeedLabel = Controls.createEl("label", { cls: "codex-speed-control" });
		this.SpeedLabel.createSpan({ text: "速度" });
		this.SpeedElement = this.SpeedLabel.createEl("select");
		const Toggles = OptionsPanel.Body.createDiv({ cls: "codex-run-toggles" });
		const UsageLabel = Toggles.createEl("label");
		this.UsageToggle = UsageLabel.createEl("input", { type: "checkbox" });
		UsageLabel.createSpan({ text: "上下文占用" });
		const CompletionLabel = Toggles.createEl("label");
		this.CompletionToggle = CompletionLabel.createEl("input", { type: "checkbox" });
		CompletionLabel.createSpan({ text: "行内补全" });
		this.CompletionToggle.addEventListener("change", () => void this.Owner.set_completion(this.CompletionToggle.checked));
		const ApplyOptions = () => void this.Owner.update_run_settings(this.ModelElement.value, this.EffortElement.value, this.SpeedElement.value as RunSpeed);
		this.ModelElement.addEventListener("change", ApplyOptions);
		this.EffortElement.addEventListener("change", ApplyOptions);
		this.SpeedElement.addEventListener("change", ApplyOptions);
		this.UsageToggle.addEventListener("change", () =>
		{
			this.Owner.State.Settings.ShowUsage = this.UsageToggle.checked;
			this.Owner.refresh();
			void this.Owner.persist();
		});
		this.CatalogElement = Composer.createDiv({ cls: "codex-catalog-status" });
		this.UsageKey = "";
		this.UsageElement = OptionsPanel.Body.createDiv({ cls: "codex-usage" });
		const Dock=Composer.createDiv({cls:"codex-dock"});
		this.ComposePanel = Panel(Dock, "codex-send-tools", "提问与发送");
		this.Input = this.ComposePanel.Body.createEl("textarea", { attr: { placeholder: "继续提问…", "aria-keyshortcuts":"Enter Shift+Enter" } });
		if(PreviousText && PreviousKey === this.draft_key()) { this.Input.value = PreviousText; }
		accessible_name(this.Input, "向 Codex 提问");
		this.DraftStatus = this.ComposePanel.Body.createDiv({ cls: "codex-draft-state", attr: { role: "status" } });
		this.Input.addEventListener("input", () => this.composer_input_changed());
		this.SkillHelp=this.ComposePanel.Body.createDiv({cls:"codex-skill-help"});
		this.SkillHelp.hidden=true;
		this.SkillHelp.createSpan({text:"Codex 已连接，但缺少可用的 math-writing。"});
		this.button(this.SkillHelp,"环境检查",()=>{void this.Owner.diagnose_environment().catch(E=>new Notice(error_text(E)));});
		this.button(this.SkillHelp,"配置 API",()=>this.Owner.open_api_setup());
		const Actions = this.ComposePanel.Body.createDiv({ cls: "codex-compose-actions" });
		this.ComposeActions = new ComposerActions(Actions, this.Input, Mode => void this.send_input(Mode), () => void this.Owner.stop_turn());
		sidebar_appearance({Root,Toolbar,Header,Session:Summary,Light:this.ConnectionLight,New,
			Reconnect:this.ReconnectButton,Dock,Options:OptionsPanel.Details!},this.app.vault.getName(),()=>{
			this.refresh_controls();this.refresh_connections();this.refresh_compose_summary();
		});
		const CaptureAnswer = () => this.capture_answer_selection();
		this.ExplanationBar?.dispose();
		this.ExplanationBar = new ExplanationActionBar(Root, (Action, Quote) => this.explain_selection(Action, Quote),Quote=>{
			try
			{
				const S=selected_proof(Quote,this.Owner.Session.Id,this.Owner.Session.Messages);
				this.Owner.open_proof(S.Text,S.Origin);
			}
			catch(E) { new Notice(error_text(E)); }
		});
		this.register(() => { this.ExplanationBar?.dispose(); this.ExplanationBar = null; });
		this.registerDomEvent(this.MessagesElement, "scroll", () => this.ExplanationBar?.hide(), { passive: true });
		this.registerDomEvent(Root.ownerDocument, "keydown", Event => { if(Event.key === "Escape") { this.ExplanationBar?.hide(); } });
		this.registerDomEvent(Root.ownerDocument, "selectionchange", CaptureAnswer);
		this.registerDomEvent(this.MessagesElement, "pointerup", CaptureAnswer);
		this.registerDomEvent(this.MessagesElement, "keyup", CaptureAnswer);
		this.refresh();
	}

	private capture_answer_selection(): void
	{
		if(!this.Opened)
		{
			return;
		}
		const SelectionValue = this.contentEl.ownerDocument.defaultView?.getSelection();
		const RangeValue = SelectionValue?.rangeCount ? SelectionValue.getRangeAt(0) : null;
		const NodeValue = RangeValue?.commonAncestorContainer;
		const ElementValue = NodeValue?.nodeType === 1 ? NodeValue as Element : NodeValue?.parentElement;
		const Body = ElementValue?.closest("details.codex-proof-basis") ? null : ElementValue?.closest<HTMLElement>(".codex-assistant .codex-message-body");
		const Card = Body?.closest<HTMLElement>(".codex-message");
		const Message = this.Owner.Session.Messages.find(Value => Value.Id === Card?.dataset.messageId && Value.Role === "assistant");
		const Previous = Message?.TurnId ? this.Owner.Session.Messages.find(M => M.Role === "user" && M.TurnId === Message.TurnId)?.Quote : null;
		this.SelectedAnswer = RangeValue && !RangeValue.collapsed && Body && !Body.dataset.editStructured && this.MessagesElement.contains(Body) && Message && SelectionValue!.toString().trim()
			? answer_quote(this.Owner.Session.Id, Message.Id, SelectionValue!.toString(), Message.Text, answer_status(Message, this.Owner.TurnId, this.Owner.Busy), { ...quote_blocks(Body, RangeValue, Message.Text, JSON.stringify([this.draft_scope(), this.Owner.Session.Id]) + ":" + Message.Id), SourcePath: source_path(this.Owner.Session.Messages, Message), RootMessageId: Previous?.RootMessageId ?? Previous?.MessageId ?? Message.Id, ...(Previous ? { ParentMessageId: Previous.MessageId } : {}), SourceReferences: answer_sources(this.Owner.Session.Messages, Message) }) : null;
		this.refresh_quote();
		this.ExplanationBar?.show(this.SelectedAnswer, this.SelectedAnswer ? RangeValue!.getBoundingClientRect() : undefined);
	}

	private explain_selection(Action: ExplanationAction, Quote: AnswerQuote): void
	{
		if(this.input_blocked() || this.Owner.BackendSaveBlocked) { new Notice("请先完成当前操作, 再带入解释"); return; }
		this.sync_draft();
		if(this.DraftRestore || this.DraftBlocked) { new Notice("请先处理待恢复的草稿"); return; }
		try
		{
			const Draft = explanation_draft(Action, Quote, this.Owner.Session.Id, this.Owner.Session.Messages, this.Input.value, this.Owner.AnswerQuote);
			this.Owner.AnswerQuote = Draft.Quote; this.SelectedAnswer = null; this.Input.value = Draft.Question;
			this.contentEl.ownerDocument.defaultView?.getSelection()?.removeAllRanges();
			this.save_draft(); this.refresh(); reveal_sidebar_panel(this.ComposePanel); this.Input.focus();
		}
		catch(E) { new Notice(error_text(E)); }
	}

	private refresh_quote(): void
	{
		if(this.Owner.AnswerQuote?.SessionId !== this.Owner.Session.Id)
		{
			this.Owner.AnswerQuote = null;
		}
		if(this.SelectedAnswer?.SessionId !== this.Owner.Session.Id)
		{
			this.SelectedAnswer = null;
		}
		if(!this.SelectedAnswer) { this.ExplanationBar?.hide(); }
		const Quote = this.Owner.AnswerQuote ?? this.SelectedAnswer;
		const CanStop = (this.Owner as SidebarOwner & { CanStop?: boolean }).CanStop ?? (this.Owner.Busy && !!this.Owner.TurnId);
		if(this.SkillHelp) { this.SkillHelp.hidden=!this.Owner.needs_math_setup; }
		this.ComposeActions?.refresh(!!this.SendingDraft || this.input_blocked() || !!this.Owner.needs_math_setup || !!this.Owner.BackendSaveBlocked, CanStop, !!this.Owner.AnswerQuote || !!this.current_material().Context?.Pair);
		this.Input.disabled = !!this.Owner.BackendSaveBlocked;
		this.refresh_compose_summary();
		if(this.QuoteValue === Quote && this.QuoteCommitted === !!this.Owner.AnswerQuote) { return; }
		this.QuoteValue = Quote; this.QuoteCommitted = !!this.Owner.AnswerQuote;
		this.QuoteElement.hidden = !Quote;
		this.Input.placeholder = this.Owner.AnswerQuote ? "追问选段 · Enter 提问" :
			Platform.isMobile ? "继续提问…" : "Enter 提问，Shift+Enter 换行";
		this.QuoteElement.empty();
		if(!Quote)
		{
			return;
		}
		const Reference = this.QuoteElement;
		Reference.open = !this.Owner.AnswerQuote;
		Reference.createEl("summary", { text: this.Owner.AnswerQuote ? "已引用回答片段" : "已选中回答片段" });
		Reference.createEl("pre", { text: Quote.SelectedText });
		this.button(Reference, "返回被引用回答", () => void this.reveal_message(Quote.MessageId, Quote));
		if(!this.Owner.AnswerQuote)
		{
			const Button = this.button(Reference, "追问这段", () =>
			{
				this.Owner.AnswerQuote = structuredClone(Quote);
				this.SelectedAnswer = null;
				this.contentEl.ownerDocument.defaultView?.getSelection()?.removeAllRanges();
				this.refresh_quote();
				this.refresh();
				this.save_draft(); this.refresh_draft_status();
				reveal_sidebar_panel(this.ComposePanel);
				this.Input.focus();
			});
			Button.addEventListener("pointerdown", Event => Event.preventDefault());
		}
		else
		{
			Reference.createDiv({ text: followup_summary(Quote), cls: "codex-message-context" });
			this.button(Reference, "取消引用", () => this.cancel_quote());
		}
		if(Quote.SelectedTruncated || Quote.SourceTruncated)
		{
			Reference.createDiv({ text: "引用已按长度限制截断", cls: "codex-message-context" });
		}
	}
	private cancel_quote(): void
	{
		this.Owner.AnswerQuote = null; this.SelectedAnswer = null;
		this.refresh_quote(); this.save_draft(true); this.refresh_draft_status(); this.refresh(); void this.Owner.NoteSessions?.flush();
	}

	private refresh_compose_summary(): void
	{
		const Summary = this.ComposePanel?.Summary;
		const State=this.Input.value.trim()?"有草稿":this.Owner.AnswerQuote?"已引用":"";
		const Label = State ? (this.ComposePanel?.Details?.closest(".is-native-compact")?"提问":"提问与发送")+" · "+State : "提问与发送";
		if(Summary && Summary.textContent !== Label) { Summary.setText(Label); }
	}

	private refresh_activity(): void
	{
		const Stage = this.Owner.RuntimeState?.Stage, Active = this.Owner.Busy || this.Owner.ChatPreparing || (!!Stage && !["idle", "offline"].includes(Stage));
		const Clock = this.Opened && Active && !!this.Owner.StartedAt;
		if(Clock && !this.ActivityTimer) { this.ActivityTimer = setInterval(() => this.refresh_activity(), 1000); }
		if(!Clock && this.ActivityTimer) { clearInterval(this.ActivityTimer); this.ActivityTimer = null; }
		if(this.ActivityElement.hidden === Active) { this.ActivityElement.hidden = !Active; }
		if(Active)
		{
			const Seconds = this.Owner.StartedAt ? Math.max(0, Math.floor((Date.now() - this.Owner.StartedAt) / 1000)) : null;
			const Label = ({ connecting: "正在连接", preparing: "准备请求", "submission-unknown": "提交结果待核对", generating: "正在生成", stopping: "正在停止", recovering: "正在恢复" } as Record<string, string>)[Stage ?? ""];
			const Text = `${this.Owner.Activity || Label || "思考中"}${Seconds !== null ? " · " + Seconds + " 秒" : ""}`;
			if(this.ActivityLabel.textContent !== Text) { this.ActivityLabel.setText(Text); }
		}
	}

	private set_options(ElementValue: HTMLSelectElement, Options: { Value: string; Label: string; Disabled?: boolean }[], Current: string): void
	{
		const Signature = JSON.stringify(Options);
		if(ElementValue.dataset.options !== Signature)
		{
			ElementValue.empty();
			for(const Option of Options)
			{
				ElementValue.createEl("option", { text: Option.Label, value: Option.Value, ...(Option.Disabled ? { attr: { disabled: "" } } : {}) });
			}
			ElementValue.dataset.options = Signature;
		}
		ElementValue.value = Current;
	}

	private refresh_controls(): void
	{
		const Settings = this.Owner.State.Settings;
		const Selected = selected_model(Settings, this.Owner.Models);
		const Setup = this.Owner.needs_api_setup;
		const Speed = run_speed(Settings), Alternate = !!this.Owner.Backend || Setup;
		const AllowUltra = this.Owner.supports_ultrafast?.() ?? false;
		const Available = speed_options(Selected, AllowUltra), SpeedAvailable = Available.includes(Speed);
		const SpeedText = !SpeedAvailable ? `${speed_label(Speed)}（不可用）` : speed_label(Speed);
		const Model=Settings.Model || (Setup ? "待配置 API" : "加载中");
		const Run=[Settings.Effort,!Alternate && Speed!=="default"?SpeedText:""].filter(Boolean).join(" / ");
		const Compact=this.contentEl.classList.contains("is-native-compact");
		const Summary=this.OptionsSummary;
		const SummaryText="模型与选项 · "+Model+(Run?" / "+Run:"");
		if(Summary && Summary.dataset.label!==(Compact?"compact:":"")+SummaryText)
		{
			Summary.dataset.label=(Compact?"compact:":"")+SummaryText;
			if(Compact)
			{
				Summary.empty();
				Summary.createSpan({text:"模型与选项 · ",cls:"codex-sr-only"});
				Summary.createSpan({text:Model,cls:"codex-model-name"});
				if(Run) { Summary.createSpan({text:Run,cls:"codex-model-run"}); }
			}
			else { Summary.setText(SummaryText); }
		}
		const ModelOptions = this.Owner.Models.map(Value => ({ Value: Value.model, Label: Value.displayName }));
		if(Settings.Model && !ModelOptions.some(Value => Value.Value === Settings.Model))
		{
			ModelOptions.push({ Value: Settings.Model, Label: `${Settings.Model} (${this.Owner.Models.length ? "当前不可用" : "加载中"})` });
		}
		if(!ModelOptions.length)
		{
			ModelOptions.push({ Value: "", Label: Setup ? "请先配置 API" : "加载模型..." });
		}
		this.set_options(this.ModelElement, ModelOptions, Settings.Model);
		const EffortOptions = (Selected?.supportedReasoningEfforts ?? []).map(Value => ({ Value: Value.reasoningEffort, Label: Value.reasoningEffort }));
		if(Alternate) { EffortOptions.unshift({ Value: "", Label: "使用服务商默认" }); }
		if(Settings.Effort && !EffortOptions.some(Value => Value.Value === Settings.Effort))
		{
			EffortOptions.push({ Value: Settings.Effort, Label: `${Settings.Effort} (请重新选择)` });
		}
		if(!EffortOptions.length)
		{
			EffortOptions.push({ Value: "", Label: Selected ? "当前模型未提供档次" : "加载思考档次..." });
		}
		this.set_options(this.EffortElement, EffortOptions, Settings.Effort);
		this.ModelElement.disabled = this.input_blocked() || Alternate || !this.Owner.Models.length;
		this.EffortElement.disabled = this.input_blocked() || !Selected || (!Selected.supportedReasoningEfforts.length && !(Alternate && Settings.Effort));
		const SpeedOptions: { Value: RunSpeed; Label: string; Disabled?: boolean }[] = Available.map(Value => ({ Value, Label: speed_label(Value) }));
		if(!SpeedAvailable)
		{
			SpeedOptions.push({ Value: Speed, Label: SpeedText, Disabled: true });
		}
		this.set_options(this.SpeedElement, SpeedOptions, Speed);
		const OnlyStandard = Available.length === 1 && SpeedAvailable;
		const SpeedReported = Array.isArray(Selected?.serviceTiers) || Array.isArray(Selected?.additionalSpeedTiers);
		const HideSpeed = Alternate || SpeedReported && OnlyStandard;
		const MoveFocus = HideSpeed && this.SpeedElement.ownerDocument.activeElement === this.SpeedElement;
		this.SpeedLabel.hidden = HideSpeed;
		this.SpeedElement.disabled = Alternate || this.input_blocked() || OnlyStandard;
		if(MoveFocus) { (this.ModelElement.disabled ? this.OptionsSummary : this.ModelElement)?.focus({ preventScroll: true }); }
		this.UsageToggle.checked = Settings.ShowUsage;
		this.CompletionToggle.checked = Settings.Completion;
		this.CatalogElement.setText(this.Owner.CatalogError);
		this.CatalogElement.hidden = !this.Owner.CatalogError;
		this.refresh_usage();
	}

	private UsageKey = "";
	private refresh_usage(): void
	{
		const Settings = this.Owner.State.Settings;
		const Usage = Settings.ShowUsage ? context_usage(this.Owner.Session.Usage) : null;
		const Key = JSON.stringify([!!Settings.ShowUsage,Usage?.Used,Usage?.Window]);
		if(this.UsageKey === Key) { return; }
		this.UsageKey = Key;
		this.UsageElement.hidden = !Settings.ShowUsage;
		this.UsageElement.empty();
		if(Settings.ShowUsage)
		{
			if(!Usage)
			{
				this.UsageElement.setText("上下文: 等待后端用量报告");
			}
			else
			{
				const Format = (Value: number) => Value.toLocaleString("en-US");
				this.UsageElement.createSpan({ text: `上下文${Usage.Percent !== null ? ` ~${Usage.Percent.toFixed(1)}%` : ""}: ${Format(Usage.Used)}${Usage.Window ? ` / ${Format(Usage.Window)}` : " tokens (窗口未知)"}` });
				if(Usage.Percent !== null)
				{
					const Progress = this.UsageElement.createEl("progress", { attr: { max: "100" } });
					accessible_name(Progress, "上下文占用估计");
					Progress.value = Usage.Percent;
				}
			}
		}
	}
	private connection_owner(): SidebarOwner & { connection_choices?: () => { Id: string; Label: string; Active: boolean }[]; choose_connection?: (Id: string) => Promise<void>; connection_label?: () => string; connection_capabilities?: () => string }
	{
		return this.Owner;
	}
	private refresh_connections(): void
	{
		if(this.ReconnectButton)
		{
			this.ReconnectButton.setText(this.Owner.needs_api_setup ? "配置 API" :
				this.contentEl.classList.contains("is-native-compact")?"重连":"手动重连");
			this.ReconnectButton.disabled=this.input_blocked() && this.Owner.RuntimeState?.Stage!=="submission-unknown" || this.Owner.Busy;
		}
		if(this.CheckButton) { this.CheckButton.disabled=this.input_blocked() || this.Owner.needs_api_setup; }
		if(!this.ConnectionRow) { return; }
		const Owner = this.connection_owner(), Choices = Owner.connection_choices?.() ?? [];
		this.ConnectionRow.hidden = Choices.length === 0;
		this.set_options(this.ConnectionSelect, Choices.map(C => ({ Value: C.Id, Label: C.Label })), Choices.find(C => C.Active)?.Id ?? "");
		this.ConnectionSelect.disabled = this.ChoosingConnection || this.input_blocked();
		this.ConnectionLabel.setText([Owner.connection_label?.(), Owner.connection_capabilities?.()].filter(Boolean).join(" · "));
	}
	private async choose_connection(Id: string): Promise<void>
	{
		const Owner = this.connection_owner(), Previous = Owner.connection_choices?.().find(C => C.Active)?.Id ?? "";
		if(this.ChoosingConnection || this.input_blocked() || !Owner.choose_connection) { this.ConnectionSelect.value = Previous; return; }
		this.ChoosingConnection = true; this.ConnectionSelect.disabled = true;
		try { await Owner.choose_connection(Id); }
		catch(ErrorValue) { this.ConnectionSelect.value = Previous; new Notice(error_text(ErrorValue)); }
		finally { this.ChoosingConnection = false; this.refresh_connections(); }
	}

	private button(Parent: HTMLElement, Label: string, Callback: () => void): HTMLButtonElement
	{
		const Button = Parent.createEl("button", { text: Label, attr: { type: "button" } });
		Button.addEventListener("click", Callback);
		return Button;
	}
	private input_blocked(): boolean
	{
		const Stage = this.Owner.RuntimeState?.Stage;
		return this.Owner.Busy || this.Owner.ChatPreparing || this.Owner.SessionDeleting || !!this.Owner.NoteSessions?.Switching || (!!Stage && !["idle", "offline"].includes(Stage));
	}
	private draft_scope(): string
	{
		return this.Owner.draft_scope?.() ?? JSON.stringify([this.app?.vault?.getName?.() ?? "legacy", "desktop"]);
	}
	private draft_key(): string
	{
		return new ComposerDraftStore(localStorage, this.draft_scope(), this.Owner.Session.Id).Key;
	}
	private resolved_material()
	{
		return resolve_material({ Scope: this.draft_scope(), SessionId: this.Owner.Session.Id, AttachContext: this.Owner.State.Settings.AttachContext, Automatic: this.automatic_snapshot(), Attachment: this.Attachment, Quote: this.Owner.AnswerQuote });
	}
	private current_material(): ComposerMaterial
	{
		const { Context, Quote, ContextOrigin } = this.resolved_material();
		return { Context, Quote, ...(ContextOrigin ? { ContextOrigin } : {}) };
	}
	private automatic_snapshot(): ContextSnapshot | null
	{
		const Snapshot = this.Owner.Capture.Snapshot;
		if(this.Owner.State.Settings.AutoCapture === false || Snapshot?.Kind !== "选区") { return null; }
		return this.Attachment && (this.Attachment.Scope !== this.draft_scope() || this.Attachment.SessionId !== this.Owner.Session.Id) && Snapshot === this.Attachment.Snapshot ? null : Snapshot;
	}
	private material_snapshot(): ContextSnapshot | null
	{
		return resolve_material({ Scope: this.draft_scope(), SessionId: this.Owner.Session.Id, AttachContext: true, Automatic: this.automatic_snapshot(), Attachment: this.Attachment, Quote: this.Owner.AnswerQuote }).Context;
	}
	accept_attachment(Snapshot: ContextSnapshot, Scope: string, SessionId: string): boolean
	{
		if(Scope !== this.draft_scope() || SessionId !== this.Owner.Session.Id)
		{
			if(this.Owner.Capture.Snapshot === Snapshot) { this.Owner.Capture.Snapshot = null; }
			return false;
		}
		this.sync_draft();
		if(this.DraftRestore) { this.restore_material(this.DraftMaterial); this.DraftRestore = false; }
		if(Snapshot.Pdf || Snapshot.PdfTarget) { this.ContextPanel?.hide(); }
		this.Attachment = { Scope, SessionId, Snapshot: structuredClone(Snapshot) };
		if(!Snapshot.Pair) { this.Owner.Capture.Snapshot = this.Attachment.Snapshot; }
		this.Owner.State.Settings.AttachContext = true;
		this.save_draft(true); this.refresh();
		return true;
	}
	forget_attachment(): void { this.Attachment = null; }
	private async attach_read_page(User:ChatMessage, Target:PageDraft, Scope:string, Id:string):Promise<void>
	{
		const Owner=this.Owner, Store=this.DraftStore;
		const Check=()=>{
			if(!this.Opened || Scope!==this.draft_scope() || Owner.Session.Id!==Id || Store!==this.DraftStore ||
				!Owner.Session.Messages.some(M=>M.Id===User.Id && M.TurnId===User.TurnId && M.Role==="user"))
			{ throw Error("会话或原提问已变化，未附图"); }
			if(this.input_blocked() || Owner.BackendSaveBlocked || this.SendingDraft || this.DraftBlocked || this.DraftError)
			{ throw Error("请先完成当前操作，再附图"); }
			if(this.DraftRestore || Owner.AnswerQuote || this.material_snapshot())
			{ throw Error("草稿已有材料，请先核对或移除附件和引用"); }
		};
		Check();
		const Snapshot=await Owner.Capture.draft_page(Target.Path,Target.Page,Target.Version,this.contentEl.ownerDocument);
		Check();
		if(!this.accept_attachment(Snapshot,Scope,Id)) { throw Error("会话已切换，未附图"); }
		if(this.ComposePanel) { reveal_sidebar_panel(this.ComposePanel); }
		this.Input.focus();
	}
	private restore_material(Material: ComposerMaterial): void
	{
		const Restored = structuredClone(Material.Context);
		if(!Restored?.Pair) { this.Owner.Capture.Snapshot = Restored; } this.Owner.AnswerQuote = structuredClone(Material.Quote);
		this.Attachment = Material.Context && (Material.ContextOrigin === "explicit" || Material.Context.Kind === "当前位置") ? { Scope: this.draft_scope(), SessionId: this.Owner.Session.Id, Snapshot: Restored! } : null;
		if(Material.Context) { this.Owner.State.Settings.AttachContext = true; }
	}
	private clear_material(): void
	{
		this.forget_attachment(); this.Owner.clear_context(); this.save_draft(true); this.refresh();
	}
	private pair_action_button(Parent:HTMLElement, Label:string, Run:()=>Promise<void>): void
	{
		const B=this.button(Parent,Label,()=>{ if(this.input_blocked()) { return; } B.disabled=true; void Run().catch(E=>new Notice(error_text(E))).finally(()=>{B.disabled=false;}); });
	}
	private pair_controls(Parent:HTMLElement, S:ContextSnapshot): void
	{
		if(S.Pdf || S.PdfTarget || S.Kind!=="选区" || !S.Version || !["源块","源文本"].includes(S.Mapping)) { return; }
		const Scope=this.draft_scope(), Id=this.Owner.Session.Id;
		// The checkbox updates in place. Bind its value to each action, not to the row's creation.
		const begin = () =>
		{
			const Attached = this.Owner.State.Settings.AttachContext;
			const Current = () => Attached === this.Owner.State.Settings.AttachContext && Scope === this.draft_scope() && Id === this.Owner.Session.Id && this.material_snapshot() === S && !this.input_blocked();
			const Attach = (P: ContextSnapshot) => { if(!Current() || !this.accept_attachment(P, Scope, Id)) { throw Error("材料或会话已变，请在当前选区重试"); } };
			return { Current, Attach };
		};
		const Row=Parent.createDiv({cls:"codex-paired-controls"});
		if(!S.Pair)
		{
			this.pair_action_button(Row,"留作对照",async()=>begin().Attach(make_pair(S,"pin")));
		}
		if(S.Pair?.Mode==="pin")
		{
			this.pair_action_button(Row,"用当前选区作乙段",async()=>{
				const { Current, Attach } = begin();
				const B=this.Owner.Capture.Snapshot;
				const Next=await this.Owner.Capture.capture("选区");
				if(Next) { Attach(make_pair(S,"manual",[excerpt(Next)])); return; }
				if(!B || !Current() || this.Owner.Capture.Snapshot!==B) { throw Error("请先在同一笔记选取乙段"); }
				const E=excerpt(B), Pair=make_pair(S,"manual",[E]);
				confirm_cached_excerpt(this.app,E,()=>{
					if(this.Owner.Capture.Snapshot!==B) { throw Error("选区已变化，请重新选择乙段"); }
					Attach(Pair);
				});
			});
		}
		if(!S.Pair || S.Pair.Mode==="pin")
		{
			this.pair_action_button(Row,"AI 跨文件对读",async()=>{ const { Attach } = begin(); const A=excerpt(S); const Items=await reading_candidates(this.app,A,this.Input.value); if(!Items.length) { throw Error("没有找到相关段落，可改用手选对读"); } Attach(make_pair(S,"agent",Items)); });
		}
		if(S.Pair)
		{
			const P=validate_pair(S);
			const Caption=P.Mode==="pin"?"已留甲段，请在正文选另一段":P.Mode==="manual"?"已选甲、乙两段":"发送时由 AI 从 "+new Set(P.Items.map(E=>E.Path)).size+" 篇笔记、"+P.Items.length+" 段中择一";
			Row.createSpan({text:Caption,cls:"codex-message-context"});
			if(P.Items.length) { this.button(Row,P.Mode==="agent"?"查看待发送候选":"对读甲乙原文",()=>{ const { Attach } = begin(); preview_pair(this.app,S,P.Mode==="agent"?(Path)=>Attach(without_candidate_file(S,Path)):undefined); }); }
		}
	}
	private supplement_pdf(Snapshot: ContextSnapshot): void
	{
		const Scope = this.draft_scope(), SessionId = this.Owner.Session.Id, Original = JSON.stringify(Snapshot);
		new PdfPageModal(this.app, this.Owner.Capture, async Value =>
		{
			if(Scope !== this.draft_scope() || SessionId !== this.Owner.Session.Id) { throw Error("会话已切换, 补图未附到其他问题"); }
			if(JSON.stringify(this.material_snapshot()) !== Original) { throw Error("待发送材料已替换, 原补图未覆盖新选择"); }
			if(!this.accept_attachment(Value, Scope, SessionId)) { throw Error("会话已切换, 补图未附到其他问题"); }
		}, structuredClone(Snapshot)).open();
	}
	private sync_draft(): void
	{
		if(!this.Input) { return; }
		try
		{
			const Next = new ComposerDraftStore(localStorage, this.draft_scope(), this.Owner.Session.Id);
			if(this.DraftStore?.Key === Next.Key)
			{
				if(!this.DraftRestore && !this.DraftError)
				{
					const Current = this.current_material(), Changed = Current.Context !== this.DraftMaterial.Context || Current.Quote !== this.DraftMaterial.Quote || Current.ContextOrigin !== this.DraftMaterial.ContextOrigin;
					this.DraftMaterial = Current;
					if(Changed && (this.Input.value || Current.Quote || Current.ContextOrigin === "explicit")) { this.save_draft(); }
				}
				return;
			}
			if(this.DraftStore && !this.save_draft()) { return; }
			const Draft = Next.load(), Held = Next.held(), Existing = this.Input.value, First = !this.DraftStore;
			this.DraftStore = Next; this.HeldDrafts = Held; this.DraftRevision = Draft?.Revision ?? 0; this.DraftError = ""; this.DraftRestore = false; this.DraftBlocked = false;
			this.DraftMaterial = Draft ? { Context: Draft.Context, Quote: Draft.Quote, ...(Draft.ContextOrigin ? { ContextOrigin: Draft.ContextOrigin } : {}) } : this.current_material();
			if(First && Existing && Draft && Existing !== Draft.Text)
			{
				this.DraftError = "当前输入与已保存草稿不同, 已保留当前输入; 请先复制内容后重新打开核对";
				this.DraftBlocked = true;
				return;
			}
			this.Input.value = First && Existing ? Existing : Draft?.Text ?? "";
			if(Draft && (Draft.Text || Draft.Quote || Draft.ContextOrigin === "explicit"))
			{
				const Current = this.current_material();
				if(Draft.Context?.Kind === "当前位置" && Draft.ContextOrigin !== "explicit") { this.DraftRestore = true; }
				else if(!Current.Context && !Current.Quote && !Existing) { this.restore_material(this.DraftMaterial); }
				else { this.DraftRestore = JSON.stringify(Current) !== JSON.stringify(this.DraftMaterial); }
				if(Draft.Context && Draft.Quote && Draft.ContextOrigin === undefined) { this.DraftRestore = true; }
			}
		}
		catch(ErrorValue) { this.DraftError = error_text(ErrorValue); }
	}
	private save_draft(UseCurrent = false): boolean
	{
		if(this.DraftBlocked) { return false; }
		if(!this.Input || !this.DraftStore) { return !this.DraftError; }
		try
		{
			const Matches = this.DraftStore.Key === this.draft_key();
			if(UseCurrent && !Matches) { throw Error("输入仍属于上一会话, 草稿未安全切换; 请先复制输入并处理保存错误"); }
			if(Matches && (UseCurrent || !this.DraftRestore)) { this.DraftMaterial = this.current_material(); }
			const Shelf = Matches ? this.Owner.NoteSessions?.Shelf : undefined;
			const Before=Shelf?.Data;
			const Keep = !!this.Input.value || !!this.DraftMaterial.Quote || this.DraftMaterial.ContextOrigin==="explicit" || !!this.SendingDraft || !!this.HeldDrafts.length;
			if(Keep) { Shelf?.draft(this.DraftStore.SessionId,true); }
			const Saved = this.DraftStore.save(this.Input.value, this.DraftMaterial, this.DraftRevision);
			this.DraftRevision = Saved?.Revision ?? 0; this.DraftError = "";
			if(!Keep) { Shelf?.draft(this.DraftStore.SessionId,false); }
			if(Before!==Shelf?.Data) { this.Picker?.refresh(this.SessionRevision,this.input_blocked()); }
			if(UseCurrent) { this.DraftRestore = false; }
			return true;
		}
		catch(ErrorValue) { this.DraftError = error_text(ErrorValue); return false; }
	}
	private refresh_draft_status(): void
	{
		if(!this.DraftStatus) { return; }
		const Rows = this.HeldDrafts.filter(D => D.Revision !== this.SendingDraft?.Revision || D.Scope !== this.SendingDraft.Scope || D.SessionId !== this.SendingDraft.SessionId);
		const CanRestore = this.can_restore_held();
		const Key = JSON.stringify([Rows.map(D => D.Revision), CanRestore, this.DraftStore?.Key, this.DraftError, this.DraftRestore, this.DraftRestore ? this.DraftMaterial : null, this.input_blocked()]);
		if(Key === this.DraftStatusKey) { return; }
		this.DraftStatusKey = Key; this.DraftStatus.empty(); this.DraftStatus.hidden = !this.DraftError && !this.DraftRestore && !Rows.length;
		if(this.DraftError) { this.DraftStatus.createDiv({ text: "草稿未保存: " + this.DraftError }); }
		if(this.DraftRestore)
		{
			this.DraftStatus.createDiv({ text: "草稿原来源/引用尚未恢复, 请先核对; 不会自动替换为当前文档" });
			const Details = this.DraftStatus.createEl("details"); Details.createEl("summary", { text: "查看草稿原来源/引用" });
			Details.createEl("pre", { text: this.DraftMaterial.Quote?.SelectedText ?? this.DraftMaterial.Context?.Path ?? "原草稿未附来源" });
			const Restore = this.button(this.DraftStatus, "恢复草稿来源/引用", () =>
			{
				if(this.input_blocked() || this.DraftStore?.Key !== this.draft_key()) { return; }
				this.restore_material({ ...this.DraftMaterial, ...(this.DraftMaterial.Context ? { ContextOrigin: "explicit" } : {}) });
				this.DraftRestore = false; this.save_draft(); this.refresh();
			});
			Restore.disabled = this.input_blocked();
			if(!this.DraftMaterial.Quote && this.DraftMaterial.Context?.Kind === "当前位置" && this.DraftMaterial.ContextOrigin !== "explicit")
			{
				const Skip = this.button(this.DraftStatus, "不附旧原文", () =>
				{
					if(!this.input_blocked() && this.save_draft(true)) { this.refresh(); }
				});
				Skip.disabled = this.input_blocked();
			}
		}
		for(const D of Rows)
		{
			const Panel = this.DraftStatus.createEl("details");
			Panel.createEl("summary", { text: "保留的发送草稿 · " + (D.Text.trim().slice(0, 20) || "附带材料") });
			Panel.createEl("pre", { text: D.Text });
			const Store = this.DraftStore!;
			const Restore = this.button(Panel, "恢复到空输入框", () => this.recover_held(Store, D));
			Restore.disabled = !CanRestore;
			this.button(Panel, "移除此备份", () => {
				if(this.DraftStore !== Store || Store.Key !== this.draft_key()) { return; }
				try { Store.release(D.Revision); this.HeldDrafts = Store.held(); }
				catch(E) { this.DraftError = error_text(E); }
				this.refresh_draft_status();
			});
		}
	}

	private can_restore_held(): boolean
	{
		return !this.SendingDraft && !this.input_blocked() && !this.DraftBlocked && !this.DraftRestore && !this.Input.value && !this.Owner.AnswerQuote && !(this.Attachment?.Scope === this.draft_scope() && this.Attachment.SessionId === this.Owner.Session.Id);
	}

	private recover_held(Store: ComposerDraftStore, D: ComposerDraft): void
	{
		if(!this.can_restore_held() || Store !== this.DraftStore || Store.Key !== this.draft_key()) { return; }
		try
		{
			if(!Store.held().some(R => R.Revision === D.Revision)) { return; }
			// Commit against the displayed revision before touching an editor or its source.
			const Saved = Store.save(D.Text, D, this.DraftRevision);
			this.DraftRevision = Saved?.Revision ?? 0; this.Input.value = D.Text; this.restore_material(D);
			Store.release(D.Revision); this.HeldDrafts = Store.held(); this.DraftError = "";
			this.refresh();
		}
		catch(E) { this.DraftError = error_text(E); this.refresh_draft_status(); }
	}

	private composer_input_changed(): void
	{
		this.ComposerInputVersion++; this.save_draft(); this.refresh_compose_summary(); this.refresh_draft_status(); void this.Owner.NoteSessions?.flush();
	}

	private async send_input(Mode: ComposeAction): Promise<void>
	{
		if(this.Owner.BackendSaveBlocked) { new Notice("回答已收到, 尚未保存; 请先重试保存, 不会重发推理"); return; }
		if(this.SendingDraft || this.input_blocked()) { return; }
		const Issues=this.resolved_material().Issues;
		if(Issues.length){this.DraftError=Issues.join("; ");this.refresh_draft_status();new Notice(this.DraftError);return;}
		this.sync_draft();
		if(this.DraftRestore) { this.refresh_draft_status(); return; }
		if(!this.save_draft(true)) { this.refresh_draft_status(); return; }
		const Text = this.Input.value;
		const Material = this.current_material(), { Quote, Context } = Material;
		if(Context?.Pair?.Mode==="pin") { new Notice("已留甲段，请先选乙段，或让 AI 跨文件选择"); return; }
		const Question = !Text.trim() && Context?.Pair && Mode==="question" ? "请对读甲乙两段，解释关键联系、差异和各自的条件。" : Text;
		if(!Question.trim()) { new Notice(Mode === "edit" ? "请写明修改要求" : "请先输入问题"); return; }
		const Store = this.DraftStore, Version = this.ComposerInputVersion, Attachment = this.Attachment;
		if(!Store) { return; }
		const Same = () => this.DraftStore === Store && Store.Scope === this.draft_scope() && Store.SessionId === this.Owner.Session.Id;
		const Scope = edit_scope(this.Owner.State.Settings.EditScope);
		let Held: ComposerDraft;
		try { Held = Store.hold(this.DraftRevision); }
		catch(E) { this.DraftError = error_text(E); this.refresh_draft_status(); return; }
		this.SendingDraft = Held; this.Input.value = "";
		if(this.Owner.AnswerQuote === Quote) { this.Owner.AnswerQuote = null; }
		if(this.Attachment?.Snapshot === Context) { this.Attachment = null; }
		const Taken = Context && this.Owner.Capture.Snapshot === Context;
		if(Taken) { this.Owner.Capture.Snapshot = null; }
		const Restore = () =>
		{
			this.Owner.AnswerQuote = Quote; this.Attachment = Attachment;
			if(Taken && !this.Owner.Capture.Snapshot) { this.Owner.Capture.Snapshot = Context; }
		};
		const VacatedAttachment = this.Attachment, Cleared = this.current_material(), AttachEnabled = this.Owner.State.Settings.AttachContext;
		const SameMaterial = () => { const M = this.current_material(); return AttachEnabled === this.Owner.State.Settings.AttachContext && M.Context === Cleared.Context && M.Quote === Cleared.Quote && M.ContextOrigin === Cleared.ContextOrigin; };
		let Accepted = false, Failure = "";
		try
		{
			if(!this.save_draft(true))
			{
				this.Input.value = Text; Restore();
				if(Store.load()?.Revision === Held.Revision) { Store.release(Held.Revision); }
				throw Error(this.DraftError);
			}
			this.refresh_compose_summary(); this.refresh_quote();
			if(Context?.Pdf || Context?.PdfTarget)
			{
				await this.Owner.Capture.Pdf.verify_snapshot(Context);
				if(!Same() || !SameMaterial()) { return; }
			}
			Accepted = await this.Owner.send_chat(Question, Context, Quote, { Mode, Scope, Role: "auto", MaterialOrigin: Material.ContextOrigin });
		}
		catch(E) { Failure = error_text(E); new Notice(Failure); }
		finally
		{
			try
			{
				if(Accepted) { Store.release(Held.Revision); }
				else if(Same() && !this.Input.value && this.ComposerInputVersion === Version && !this.Owner.AnswerQuote && this.Attachment === VacatedAttachment)
				{
					// A different window may have edited the draft while this one was waiting.
					const Saved = Store.save(Text, Material, this.DraftRevision);
					this.DraftRevision = Saved?.Revision ?? 0; this.Input.value = Text;
					if(SameMaterial()) { Restore(); }
					else { this.DraftRestore = true; }
					this.DraftMaterial = Material;
					Store.release(Held.Revision);
				}
				if(this.DraftStore?.Key === Store.Key) { this.HeldDrafts = Store.held(); }
			}
			catch(E) { Failure = error_text(E); if(this.DraftStore === Store) { this.HeldDrafts = [Held, ...this.HeldDrafts.filter(D => D.Revision !== Held.Revision)]; } }
			this.SendingDraft = null;
			if(Same() && (Taken || Attachment)) { this.refresh(); }
			if(Same() && Failure) { this.DraftError = Failure; }
			this.refresh_compose_summary(); this.refresh_quote(); this.refresh_draft_status();
			void this.Owner.NoteSessions?.flush();
		}
	}
	has_pending_input(): boolean { return !!this.SendingDraft || !!this.Input?.value.trim() || !!this.EditingId; }

	private readonly Updates = new SidebarUpdates(Parts =>
	{
		if(!this.Opened || !this.StatusElement) { return; }
		if(this.RenderSession !== this.Owner.Session.Id) { this.refresh(); return; }
		if(Parts.has("usage")) { this.refresh_usage(); }
		if(Parts.has("status")) { this.refresh_status(); }
		if(Parts.has("messages")) { this.paint_messages(); }
	});

	invalidate(...Changes: SidebarPart[]): void
	{
		if(this.Opened) { this.Updates.invalidate(...Changes); }
	}

	private refresh_status(): void
	{
		const Session = this.Owner.Session;
		const Health = this.Owner.ConnectionState;
		if(this.ConnectionLight && this.ConnectionHealth && Health)
		{
			if(this.ConnectionLight.textContent!==Health.Label) { this.ConnectionLight.setText(Health.Label); }
			if(this.ConnectionLight.dataset.tone!==Health.Tone) { this.ConnectionLight.dataset.tone=Health.Tone; }
			const Detail = `工具：${Health.Tools}　请求：${Health.Request}`;
			if(this.ConnectionHealth.textContent!==Detail) { this.ConnectionHealth.setText(Detail); }
		}
		this.RenderStatus = this.Owner.Status; this.RenderActivity = this.Owner.Activity;
		const Effective = [Session.EffectiveModel, Session.EffectiveEffort, tier_label(Session.EffectiveTier)].filter(Boolean).join(" / ");
		const Text = `${this.Owner.Status}${Effective ? ` | 最近请求: ${Effective}` : ""} | ${this.Owner.SkillStatus}`;
		if(this.StatusElement.textContent !== Text) { this.StatusElement.setText(Text); }
		this.refresh_activity();
	}

	refresh(): void
	{
		this.Updates.reset();
		if(!this.Opened || !this.StatusElement)
		{
			return;
		}
		const Session = this.Owner.Session;
		const ReadingKey = this.reading_context();
		if(ReadingKey !== this.FocusOwner) { close_focus(this.MessagesElement?.parentElement); this.FocusOwner = ReadingKey; }
		this.ReadingNavigation.enter(ReadingKey);
		this.sync_draft(); this.refresh_draft_status();
		if(this.SessionOptionsSource !== this.Owner.State.Sessions || this.SessionOptionsCount !== this.Owner.State.Sessions.length ||
			!this.Owner.NoteSessions?.Shelf?.Preview && this.SessionLabels.get(Session.Id) !== Session.Title)
		{
			this.SessionOptionsSource = this.Owner.State.Sessions; this.SessionOptionsCount = this.Owner.State.Sessions.length; this.SessionRevision++;
			this.SessionLabels = new Map(this.Owner.State.Sessions.map(S=>[S.Id,S.Title]));
		}
		const Conflicts = [...new Map([...(this.Owner.State.Sync?.Conflicts ?? []), ...(this.Owner.State.MessageConflicts ?? [])].map(C =>
		{
			let Key = this.ConflictBodies.get(C); if(Key === undefined) { Key = JSON.stringify(C); this.ConflictBodies.set(C, Key); }
			return [Key, C] as const;
		})).values()];
		// Stable evidence bodies are cached once. Frame signatures contain only references and small labels.
		const ConflictChanged = Conflicts.length !== this.DisplayedConflicts.length || Conflicts.some((C, I) => C !== this.DisplayedConflicts[I]);
		const ConflictKey = JSON.stringify([this.Owner.State.Sync?.Scope, this.SessionRevision, this.Owner.State.DeletedSessionIds]);
		if(this.ConflictsElement && (ConflictChanged || ConflictKey !== this.ConflictsKey))
		{
			this.ConflictsKey = ConflictKey; this.DisplayedConflicts = Conflicts;
			render_sync_conflicts(this.ConflictsElement, Conflicts, this.Owner.State, (Key, Choice) => this.Owner.resolve_message_conflict(Key, Choice));
		}
		const Temporary=!!this.Owner.NoteSessions?.Shelf?.Preview;
		if(this.NavigationKind)
		{
			const Kind=Temporary?"临时 · ":"会话 · ";
			if(this.NavigationKind.textContent!==Kind)
			{
				this.NavigationKind.setText(Kind);
				this.NavigationKind.classList.toggle("is-temporary",Temporary);
			}
		}
		if(this.NavigationSummary && this.NavigationSummary.textContent!==Session.Title) { this.NavigationSummary.setText(Session.Title); }
		this.refresh_status();
		const Notes = this.Owner.NoteSessions;
		this.NoteSessionBind.disabled = !Notes?.Path || this.input_blocked();
		if(this.DeleteSessionButton) { this.DeleteSessionButton.disabled = this.input_blocked() || !!Notes?.Shelf?.Preview; }
		this.refresh_controls();
		this.refresh_connections();
		this.refresh_completion();
		this.refresh_quote();
		this.refresh_pending_save_statuses();
		this.Picker?.refresh(this.SessionRevision,this.input_blocked());
		const Snapshot = this.material_snapshot(), Material = this.current_material();
		this.PdfBoxButton.hidden = !this.Owner.can_capture_pdf_box();
		this.SelectionPreview.update(Snapshot, !!Material.Context);
		this.BookButton.hidden = !this.Owner.Capture.reading_path?.()?.toLowerCase().endsWith(".pdf");
		this.refresh_compose_summary();
		const Reading = !Snapshot && !Material.Quote && this.Owner.State.Settings.AutoCapture ? this.Owner.Capture.reading_path() : null;
		this.describe_context(Reading);
		const PointPage = Reading && (!this.Owner.Backend || this.Owner.api_reading?.()) ? this.Owner.Capture.Spot?.selected : undefined;
		const ControlOwner = JSON.stringify([this.draft_scope(), Session.Id, Reading, PointPage]);
		const ContextKey = this.ContextOwner === ControlOwner && this.ContextValue === Snapshot && this.ContextQuoteValue === Material.Quote ? this.ContextKey : JSON.stringify([ControlOwner, Snapshot, Material.Quote]);
		this.ContextOwner=ControlOwner;
		this.ContextValue = Snapshot;
		this.ContextQuoteValue = Material.Quote;
		if(ContextKey !== this.ContextKey)
		{
			this.ContextKey = ContextKey; this.ContextElement.empty();
			if(Material.Quote)
			{
				const Reference = this.ContextElement.createEl("details"); Reference.createEl("summary", { text: "本轮引用的回答片段" });
				Reference.createEl("pre", { text: Material.Quote.SelectedText });
				this.button(Reference, "取消引用", () => this.cancel_quote());
				this.button(Reference, "返回被引用回答", () => void this.reveal_message(Material.Quote!.MessageId, Material.Quote!));
			}
			const Attachment = Snapshot || Reading ? this.ContextElement.createDiv({ cls: "codex-context-attachment" }) : null;
			if(Attachment)
			{
				const Label = Attachment.createEl("label", { cls: "codex-context-label" });
				const Checkbox = Label.createEl("input", { type: "checkbox" });
				Checkbox.checked = this.Owner.State.Settings.AttachContext;
				Checkbox.addEventListener("change", () =>
				{
					this.Owner.State.Settings.AttachContext = Checkbox.checked;
					this.save_draft(true); this.refresh();
					void this.Owner.persist();
				});
				Label.createSpan({ text: Reading ? "仅附阅读位置" : Snapshot?.Pair ? "附上对读材料" :
					Snapshot?.Pdf ? "附上 PDF 页图" : Snapshot?.Kind==="选区" ? "附上选区" : "附上捕获的正文" });
				if(Snapshot) { this.button(Attachment, "移除附件", () => this.clear_material()); }
			}
			if(Reading)
			{
				this.ContextElement.createDiv({ text: Reading, cls: "codex-message-context" });
				if(this.Owner.State.Settings.AttachContext)
				{
					if((!this.Owner.Backend || this.Owner.api_reading?.()) && Reading.toLowerCase().endsWith(".pdf"))
					{
						const Locator=this.ContextElement.createDiv({cls:"codex-spot-line"});
						Locator.createDiv({cls:"codex-spot"});
						if(PointPage)
						{
							this.button(Locator,"清除点选",()=>{
								this.Owner.Capture.Spot.clear(); this.refresh();
							});
						}
						if(this.ContextPanel?.Trigger.getAttribute("aria-expanded")==="true") { display_spot(this.ContextElement,this.Owner.Capture); }
					}
					this.ContextElement.createDiv({cls:"codex-reading-hint",text:this.Owner.api_reading?.() ? "已允许当前 API 在本轮按需补读这份文件。" : this.Owner.Backend ?
						"此连接不会自行读取正文。要问原文，请选段或附图。" : Reading.toLowerCase().endsWith(".pdf") ?
						"轻点公式定位，滚动后跟随视野。" : "不预发正文。Codex 可从这里按需补读。"});
				}
			}
			else if(Snapshot && Attachment)
			{
				this.pair_controls(this.ContextElement,Snapshot);
				if(Snapshot.PdfTarget?.Kind === "text") { this.button(Attachment, "补充同页图像", () => this.supplement_pdf(Snapshot)); }
				if(Snapshot.PdfTarget?.Kind === "text" && Snapshot.Pdf)
				{
					this.button(Attachment, "移除补图", () =>
					{
						const TextOnly = structuredClone(Snapshot); delete TextOnly.Pdf;
						this.accept_attachment(TextOnly, this.draft_scope(), this.Owner.Session.Id);
					});
				}
				if(Snapshot.Pdf || Snapshot.PdfTarget) { this.button(Attachment, "替换附件", () => this.Owner.open_pdf()); }
				if(Snapshot.Pdf) { Attachment.createDiv({ text: `手动附件 ${Snapshot.Pdf.Pages.length}/2 张图（含整页和局部图）` }); }
				const Details = this.ContextElement.createEl("details");
				Details.createEl("summary", { text: `${Snapshot.Path}${Snapshot.LineStart !== null ? `:${Snapshot.LineStart + 1}` : ""}` });
				Details.createDiv({ text: Snapshot.Heading || "未定位标题", cls: "codex-context-heading" });
				Details.createDiv({ text: `${Snapshot.Kind} · ${Snapshot.Mode} · ${Snapshot.Mapping}` });
				if(Snapshot.Text) { Details.createEl("pre", { text: Snapshot.Text }); }
				if(Snapshot.SelectedText && Snapshot.SelectedText !== Snapshot.Text) { Details.createEl("pre", { text: Snapshot.SelectedText }); }
				explanation_preview(this.ContextElement, Snapshot);
				pdf_preview(Details, Snapshot, this.Owner.PdfImages);
				const Completeness = context_completeness(Snapshot); Details.createDiv({ text: `${Completeness.Selection} · ${Completeness.Background}` });
			}
			else
			{
				this.ContextElement.createDiv({ text: Material.Quote ? "未选择本轮附件; 自动捕获不会混入引用追问" : "尚未捕获上下文" });
			}
		}
		const ContextCheckbox = this.ContextElement.querySelector<HTMLInputElement>(".codex-context-label input");
		if(ContextCheckbox) { ContextCheckbox.checked = this.Owner.State.Settings.AttachContext; }
		const Background = this.ContextElement.querySelector<HTMLElement>(".codex-explanation-background");
		if(Background) { Background.hidden = !Material.Context; }

		const Switched = this.RenderSession !== Session.Id;
		this.RenderSession = Session.Id;
		const Urgent = Switched || this.WasBusy !== this.Owner.Busy;
		this.WasBusy = this.Owner.Busy;
		if(Urgent && this.RenderTimer) { clearTimeout(this.RenderTimer); this.RenderTimer = null; }
		if(!this.RenderTimer)
		{
			this.RenderTimer = setTimeout(() =>
			{
				this.RenderTimer = null;
				void this.render_messages();
			}, Urgent ? 0 : 16);
		}
		void this.Owner.NoteSessions?.flush();
	}

	private describe_context(Reading: string | null): void
	{
		const Material = this.current_material(), Snapshot = Material.Context;
		const Pages=Snapshot?.Pdf?.Pages;
		const Attachment=Snapshot?.Pair ? ({pin:"已留甲段",manual:"甲乙对读",agent:"跨文件候选"}[Snapshot.Pair.Mode]) :
			Pages?.length ? Snapshot?.PdfTarget?.Kind==="text" ? "选文+图" :
				Pages.some(P=>P.Kind==="region") ? "框选 "+Pages.length+" 图" :
				Pages.length===1 ? "第"+Pages[0].Number+"页图" : "2 张页图" :
			Snapshot?.PdfTarget?.Kind==="text" ? "PDF 选文" : Snapshot?.Kind;
		const Point = (!this.Owner.Backend || this.Owner.api_reading?.()) && this.Owner.Capture.Spot?.selected;
		this.ContextPanel?.describe([Material.Quote ? "引用" : "",Attachment].filter(Boolean).join(" + ") ||
			(Reading && this.Owner.State.Settings.AttachContext ? (Point ? "已点选" : "仅位置") : "未附带"));
	}

	reveal_pdf_context(): void { this.ContextPanel?.show(true); }

	forget_session(Id: string): void
	{
		this.ReadingNavigation.forget(JSON.stringify([this.draft_scope(), Id]));
		this.Version++; this.LastRendered = "";
		if(this.SelectedAnswer?.SessionId === Id) { this.SelectedAnswer = null; }
		if(this.Attachment?.SessionId === Id) { this.Attachment = null; }
		if(this.EditingSession === Id) { this.EditingSession = ""; this.EditingId = ""; this.EditText = ""; }
		this.MessageList?.forget(JSON.stringify([this.draft_scope(), Id]));
		this.HistoryWindow.forget(JSON.stringify([this.draft_scope(), Id]));
		this.HistoryStates.delete(JSON.stringify([this.draft_scope(), Id]));
	}
	history_changed(SessionId: string, Ids?: readonly string[]): void
	{
		const Context = JSON.stringify([this.draft_scope(), SessionId]);
		this.HistoryStates.get(Context)?.invalidate(Ids);
		if(this.Rendering && SessionId === this.RenderSession) { this.RedrawAfterPaint = true; }
		if(!Ids) { this.SessionOptionsSource = undefined; this.ConflictBodies = new WeakMap(); }
	}
	live_delta(Message: ChatMessage): boolean
	{
		const Mounted = this.MountedReading;
		if(!Mounted || !this.MessageList || this.Rendering || this.RenderTimer || this.RenderStatus !== this.Owner.Status || this.RenderActivity !== this.Owner.Activity) { return false; }
		const Current = () => this.Opened && this.MountedReading === Mounted && this.RenderSession === this.Owner.Session.Id &&
			Mounted.Scope === this.draft_scope() && this.Owner.Busy && !!Message.TurnId && Message.TurnId === this.Owner.TurnId &&
			!Message.CompletionStatus && !Message.ArchivedOnly && !Message.BackendResult;
		return Current() && this.MessageList.queue_text(Message.Id, Message, Current);
	}

	private message_plan()
	{
		this.ReadingNavigation.enter(this.reading_context());
		const Session = this.Owner.Session, Messages = Session.Messages;
		const Context = JSON.stringify([this.draft_scope(), Session.Id]);
		let State = this.HistoryStates.get(Context);
		if(!State) { State = new HistoryRenderState(); this.HistoryStates.set(Context, State); }
		this.HistoryStates.delete(Context); this.HistoryStates.set(Context, State);
		while(this.HistoryStates.size > 3) { this.HistoryStates.delete(this.HistoryStates.keys().next().value!); }
		const Visible = this.HistoryWindow.select(Context, Messages, this.MessageList?.has_context(Context) ?? false);
		State.prepare(Messages, Visible.Items, this.Owner.Busy ? this.Owner.TurnId : null);
		this.EditState.update(this.Owner.Edits?.Store.Data);
		const Followups = State.Followups;
		const Items = Visible.Items.map(Current =>
		{
			const Message = { ...Current }, User = State!.user(Current), Bound = User && User !== Current ? [User, Message] : [Message], Source = State!.source(Current);
			const Task = structured_task(Bound, Message);
			const EditState = Task?.Action === "edit" ? [this.Owner.Edits?.Error, this.Owner.Edits?.ErrorTaskId, this.EditState.key(Task.Id), this.Owner.Edits?.Cache?.Turns] : null;
			const Operation = Message.OperationId ? this.Owner.operation_state?.(Message.OperationId) : null;
			const OperationKey = Operation ? [Operation.Status, Operation.Error, Operation.TurnId, Operation.Attempted] : null;
			let LedgerKey: number | undefined;
			if(Message.InputLedger) { LedgerKey = this.LedgerKeys.get(Message.InputLedger); if(LedgerKey === undefined) { LedgerKey = ++this.NextLedgerKey; this.LedgerKeys.set(Message.InputLedger, LedgerKey); } }
			const Live = this.Owner.Busy && !!Message.TurnId && Message.TurnId===this.Owner.TurnId && !Message.ArchivedOnly && (!User?.Task || User.Task.Action === "edit") && !Message.BackendResult && !Message.CompletionStatus && (Message.Role==="assistant" || Message.Role==="reasoning");
			const Unanswered=State!.unanswered_read(Message);
			return { Id: Message.Id, ...(Live?{ StreamRevision: State!.version(Message.Id), StreamSource:Current }:{}), Key: JSON.stringify([this.draft_scope(), Live?["live",Message.Role,Message.TurnId,Message.Phase,Message.OperationId]:State!.version(Message.Id), Source.Key, Followups.get(Message.Id), OperationKey, Message.Role === "user" ? [this.input_blocked(), this.EditingId === Message.Id, LedgerKey, Unanswered] : null, EditState]), Render: () => this.render_card(Message, Bound, Followups, Source, Context + ":" + Message.Id, Live, Unanswered) };
		});
		const Pending = this.Owner.PendingBackendSaves ?? [], Keep = new Set(Pending.map(P => P.Key));
		for(const Id of this.PendingSaveKeys.keys()) { if(!Keep.has(Id)) { this.PendingSaveKeys.delete(Id); } }
		for(const Value of Pending)
		{
			const Old = this.PendingSaveKeys.get(Value.Key), Same = Old && Old.Text === Value.Text && Old.Status === Value.Status;
			const Revision = Same ? Old.Revision : ++this.NextPendingSaveKey;
			this.PendingSaveKeys.set(Value.Key, { Text: Value.Text, Status: Value.Status, Revision });
			Items.push({ Id: "pending-save:" + Value.Key, Key: "pending-save:" + Revision, Render: () => this.render_pending_save(Value) });
		}
		const HistoryState = (this.Owner.State?.Sync as any)?.History?.[Session.Id]?.Status;
		return { Session, Messages, Context, Visible, Items, HistoryState, Signature: JSON.stringify([Context, Visible.Signature, HistoryState, Items.map(Item => [Item.Id, Item.Key, Item.StreamRevision])]) };
	}
	private paint_messages(): void
	{
		if(this.RenderTimer) { clearTimeout(this.RenderTimer); this.RenderTimer = null; }
		void this.render_messages();
	}

	private async render_messages(): Promise<void>
	{
		if(!this.Opened) { return; }
		if(this.Rendering) { this.RedrawAfterPaint = true; return; }
		if(this.EditingSession !== this.Owner.Session.Id) { this.EditingId = ""; }
		const { Session, Context, Visible, Items, HistoryState, Signature } = this.message_plan();
		const Scope = this.draft_scope(), Window = this.HistoryWindow.snapshot(Context);
		this.refresh_pending_save_statuses();
		if(Signature === this.LastRendered && this.MessageList) { return; }
		this.Rendering = true; this.RedrawAfterPaint = false;
		let Settled!: () => void; this.RenderingDone = new Promise(Resolve => { Settled = Resolve; });
		const Version = ++this.Version;
		this.MessageList ??= new MessageList(this.MessagesElement, () =>
		{
			this.ReadingNavigation.cancel();
			if(this.ActiveNavigation) { this.Version++; this.LastRendered = ""; }
		});
		const PreparedSignature = Signature;
		try
		{
			if(HistoryState === "unloaded")
			{
				Items.unshift({ Id: "history-loading:" + Context, Key: "history-loading", Render: async () =>
				{
					const Element = this.MessagesElement.ownerDocument.createElement("div"); Element.className = "codex-history-load";
					Element.setAttribute("role", "status"); Element.textContent = "原始历史尚未加载完成; 当前缓存可能不是最新版本. 读取失败时保留原记录, 不按空历史处理.";
					return { Element, Dispose: () => {} };
				} });
			}
			if(Visible.Earlier || Visible.Later)
			{
				Items.unshift({ Id: "history-controls:" + Context, Key: "history-controls:" + Visible.Earlier + ":" + Visible.Later, Render: async () =>
				{
					const Element = this.MessagesElement.ownerDocument.createElement("div"); Element.className = "codex-history-load"; Element.dataset.historyControls = "true";
					if(Visible.Earlier) { this.button(Element, `加载更早 ${Math.min(this.HistoryWindow.Batch, Visible.Earlier)} 条 (还有 ${Visible.Earlier} 条)`, () =>
					{
						this.HistoryWindow.older(Context, this.Owner.Session.Messages); this.Version++; this.LastRendered = ""; this.refresh();
					}); }
					if(Visible.Later)
					{
						this.button(Element, `查看较新 ${Math.min(this.HistoryWindow.Batch, Visible.Later)} 条`, () => { this.HistoryWindow.newer(Context, this.Owner.Session.Messages); this.Version++; this.LastRendered = ""; this.refresh(); });
						this.button(Element, `回到最新回答 (后续 ${Visible.Later} 条)`, () => { this.HistoryWindow.latest(Context); this.Version++; this.LastRendered = ""; this.refresh(); });
					}
					return { Element, Dispose: () => {} };
				} });
			}
			if(!Items.length)
			{
				Items.push({ Id: "welcome", Key: "welcome", Render: async () =>
				{
					const Element = this.MessagesElement.ownerDocument.createElement("div"); Element.className = "codex-welcome";
					Element.textContent = HistoryState === "unloaded" ? "当前会话的原始记录尚未加载, 正在核对; 不会把未加载内容当作空历史." :
						this.Owner.needs_api_setup ? "展开「会话」，配置 API 后即可提问。" :
						this.Owner.Backend ? "问到原文时，请先选段或附上 PDF 页图。" :
						"选中原文提问，或在阅读处直接问。仅附位置时，Codex 可按需补读。";
					return { Element, Dispose: () => {} };
				} });
			}
			if(await this.MessageList.update(Context, Items, () => this.Opened && Version === this.Version && Scope === this.draft_scope() && this.Owner.Session.Id === Session.Id && Context === JSON.stringify([this.draft_scope(), this.Owner.Session.Id]))) { this.LastRendered = PreparedSignature; this.MountedReading = { Context, Scope, Window }; this.refresh_reading_returns(); this.refresh_pending_save_statuses(); }
			else if(this.Opened) { this.refresh(); }
		}
		finally
		{
			this.Rendering = false;
			Settled();
			// Only rebuild a plan if an invalidation raced asynchronous Markdown.
			if(this.RedrawAfterPaint && !this.RenderTimer) { this.invalidate("messages"); }
		}
	}

	private async render_card(Message: ChatMessage, Messages: ChatMessage[], Followups = followup_index(Messages), Source?: ReturnType<HistoryRenderState["source"]>, MessageKey?: string, Live = false, Unanswered = false): Promise<MessageNode>
	{
		let Stream:LiveMarkdown|undefined;
		const RenderComponent = new Component(); RenderComponent.load();
		const RenderScope = this.draft_scope(), RenderSessionId = this.Owner.Session.Id;
		const Navigate = (Id: string, Quote?: AnswerQuote) =>
		{
			if(RenderScope === this.draft_scope() && RenderSessionId === this.Owner.Session.Id) { void this.reveal_message(Id, Quote); }
		};
		try
		{
			const Card = this.MessagesElement.ownerDocument.createElement("div");
			Card.className = `codex-message codex-${Message.Role}`;
			const Structured = structured_task(Messages, Message);
			Card.dataset.messageId = Message.Id;
			const Header = Card.createDiv({ cls: "codex-message-label" });
			Header.createSpan({ text: Message.Role === "user" ? "你" : Message.Role === "assistant" ? "Codex" : Message.Role === "reasoning" ? "思考摘要" : "状态" });
			if(Message.Role === "assistant" || Message.Role === "user")
			{
				const Context = this.reading_context(), Return = this.button(Header, "返回刚才阅读处", () => { if(Context === this.reading_context()) { void this.return_reading(); } });
				Return.className = "codex-reading-return"; Return.hidden = !this.ReadingNavigation.target(Context);
			}
			const Operation = Message.OperationId ? this.Owner.operation_state?.(Message.OperationId) : null;
			if(Operation)
			{
				if(Operation.Status === "completed" && Message.Role === "user")
				{
					Header.createSpan({ cls:"codex-sent-status", text: operation_label(Operation.Status) });
				}
				else { Card.createDiv({ cls: "codex-operation-state", text: operation_label(Operation.Status), attr: { role: "status" } }); }
				if(Operation.Error) { const Details = Card.createEl("details"); Details.createEl("summary", { text: "操作详情" }); Details.createDiv({ text: Operation.Error }); }
				if(["local", "received"].includes(Operation.Status) && Operation.Attempted === false && Message.OperationId)
				{
					const OpId = Message.OperationId, Resume = this.button(Card, "继续发送已保存问题", () =>
					{
						Resume.disabled = true; void this.Owner.resume_operation(OpId).catch(E => new Notice(error_text(E))).finally(() => { Resume.disabled = false; });
					});
					Resume.disabled = this.input_blocked();
				}
				if(["local", "queued", "received", "unknown", "submission-unknown", "submitting", "running"].includes(Operation.Status) && Message.OperationId)
				{
					const OpId = Message.OperationId, Check = this.button(Card, "核对操作状态", () =>
					{
						Check.disabled = true; void this.Owner.reconcile_operation(OpId).catch(E => new Notice(error_text(E))).finally(() => { Check.disabled = false; });
					});
				}
			}
			if(Message.Role === "assistant")
			{
				this.button(Header, "复制", () =>
				{
					if(!navigator.clipboard?.writeText)
					{
						new Notice("当前环境无法访问剪贴板, 请选中文字后使用系统复制");
						return;
					}
					void navigator.clipboard.writeText(Message.Text).catch(() => new Notice("复制失败, 请使用系统复制"));
				});
				if(Message.BackendResult)
				{
					render_backend_result(Card, Message.BackendResult);
					const ContinueOwner = this.Owner as SidebarOwner & { continue_answer?: (Id: string) => Promise<unknown> };
					if(["partial", "unknown"].includes(Message.BackendResult.Status) && Message.Text.trim() && ContinueOwner.continue_answer)
					{
						const Continue = this.button(Header, "继续这份回答", () =>
						{
							Continue.disabled = true;
							void ContinueOwner.continue_answer!(Message.Id).catch(ErrorValue => new Notice(error_text(ErrorValue))).finally(() => { Continue.disabled = this.input_blocked(); });
						});
						Continue.disabled = this.input_blocked();
					}
				}
			}
			if(Message.Role === "user" && (!Message.Task || Message.Task.Action === "edit"))
			{
				this.button(Header, "编辑", () =>
				{
					if(this.input_blocked())
					{
						return;
					}
					this.EditingId = Message.Id;
					this.EditingSession = this.Owner.Session.Id;
					this.EditText = Message.Text;
					this.refresh();
				}).disabled = this.input_blocked();
				this.button(Header, "重新发送", () => void this.Owner.resend_message(Message.Id)).disabled = this.input_blocked();
			}
			const Ledger = Message.Role === "user" ? Message.InputLedger : undefined;
			const Sent = !!Ledger && !!(Message.TurnId || Operation?.TurnId);
			if(Message.ContextLabel && !Sent)
			{
				Card.createDiv({ cls: "codex-message-context", text: Message.ContextLabel });
			}
			if(Message.Role === "user" && Message.Context?.Pair)
			{
				const S=Message.Context;
				this.button(Card,"查看本轮对读材料",()=>{ try { preview_pair(this.app,S); } catch(E) { new Notice(error_text(E)); } });
			}
			if(Message.Role === "user" && Message.Quote)
			{
				const Quoted = Card.createEl("details"); Quoted.createEl("summary", { text: "本轮引用的回答片段" });
				Quoted.createEl("pre", { text: Message.Quote.SelectedText });
				this.button(Quoted, "返回被引用回答", () => Navigate(Message.Quote!.MessageId, Message.Quote!));
			}
			const Content = Message.Role === "reasoning" ? Card.createEl("details") : Card;
			if(Message.Role === "reasoning")
			{
				Content.createEl("summary", { text: "查看 Codex 返回的思考摘要" });
			}
			const Body = Content.createDiv({ cls: "codex-message-body markdown-rendered" });
			if(Message.Role === "user" && this.EditingId === Message.Id)
			{
				const Editor = Body.createEl("textarea", { cls: "codex-edit-message" });
				accessible_name(Editor, "编辑已发送内容");
				Editor.value = this.EditText;
				Editor.addEventListener("input", () => { this.EditText = Editor.value; });
				const Actions = Body.createDiv({ cls: "codex-edit-actions" });
				this.button(Actions, "保存并重发", () =>
				{
					if(this.input_blocked() || !this.EditText.trim() || this.EditingSession !== this.Owner.Session.Id)
					{
						return;
					}
					const Text = this.EditText;
					this.EditingId = "";
					void this.Owner.resend_message(Message.Id, Text);
				}).disabled = this.input_blocked();
				this.button(Actions, "取消", () => { this.EditingId = ""; this.refresh(); });
				Body.createDiv({ cls: "codex-message-context", text: "将使用原消息上下文创建分支, 原会话保留." });
			}
			else if(Live && Structured?.Action === "edit")
			{
				// A partial proposal is neither Markdown nor a validated diff. Retain
				// the card while the host collects deltas; the terminal key replaces it.
				Body.dataset.editStructured = "true";
				Body.createDiv({ text: "正在生成修改稿…", cls: "codex-message-context", attr: { role: "status" } });
			}
			else if(Structured?.Action === "edit" && (Message.BackendResult ? Message.BackendResult.Status !== "completed" : Message.CompletionStatus && Message.CompletionStatus !== "completed"))
			{
				Body.dataset.editStructured = "true";
				Body.createDiv({ text: "此输出尚未完整完成, 不可采用为修改提案; 原始正文保留供查看和复制" });
				Body.createEl("pre", { text: Message.Text });
			}
			else if(Structured?.Action === "edit")
			{
				await render_edit(this.app, Body, this.Owner.Edits, Structured, RenderComponent, () => this.Owner.refresh(), () => this.Owner.Edits!.retry_result(Structured.Id, this.Owner.Session.Messages));
				const Raw = Body.createEl("details"); Raw.createEl("summary", { text: "查看原始修改输出" }); Raw.createEl("pre", { text: Message.Text });
			}
			else if(Live)
			{
				const Path=Source?.Path??source_path(Messages,Message), Directory=(P:string)=>P.slice(0,P.lastIndexOf("/")+1);
				const Moved=(Source?.Sources??answer_sources(Messages,Message)).some(R=>R.Path===Path&&R.CurrentPath&&Directory(R.CurrentPath)!==Directory(Path));
				const Missing=!!Path&&typeof this.app?.vault?.getFileByPath==="function"&&!this.app.vault.getFileByPath(Path);
				Stream=new LiveMarkdown(Body,async(Text,Root,C)=>{await MarkdownRenderer.render(this.app,Text,Root,Path,C);bind_sidebar_links(Root,C,this.LinkPreview,Path,Moved||Missing);});
				RenderComponent.register(()=>Stream!.dispose());
			}
			else if(Message.Role === "assistant" && Message.BackendResult && !Message.Text.trim())
			{
				Body.createDiv({ text: "未收到正文", cls: "codex-message-context" });
			}
			else if(Message.Role === "assistant" || Message.Role === "reasoning")
			{
				const WorkUser = Message.TurnId ? Messages.find(Value => Value.Role === "user" && Value.TurnId === Message.TurnId) : undefined, WorkTask=WorkUser?.Task;
				if(WorkTask && (WorkTask.Action !== "edit" || !safe_math_markdown(Message.Text))) { Body.createEl("pre", { text: Message.Text }); }
				else
				{
					const Path = Source?.Path ?? source_path(Messages, Message);
					await MarkdownRenderer.render(this.app, Message.Text || "...", Body, Path, RenderComponent);
					const Directory = (P: string) => P.slice(0, P.lastIndexOf("/") + 1), Moved = (Source?.Sources ?? answer_sources(Messages, Message)).some(Ref => Ref.Path === Path && Ref.CurrentPath && Directory(Ref.CurrentPath) !== Directory(Path)), Missing = !!Path && typeof this.app?.vault?.getFileByPath === "function" && !this.app.vault.getFileByPath(Path);
					if(WorkUser?.Context?.Pair && Message.Role==="assistant" && Message.Phase!=="commentary" && Message.CompletionStatus==="completed" && (!Message.BackendResult || Message.BackendResult.Status==="completed")) { render_pair_result(this.app, Body, Card, WorkUser.Context, Message.Text); }
					const VerifiedLinks=new Map<HTMLAnchorElement,()=>void>();
					bind_sidebar_links(Body, RenderComponent, this.LinkPreview, Path, Moved || Missing,VerifiedLinks);
					if(Message.Role === "assistant")
					{
						bind_answer_blocks(Body, Message.Text, MessageKey);
						const OriginalText = Message.Text;
						const Output = interactive_output(OriginalText, Message.Phase !== "commentary" && Message.CompletionStatus === "completed" && (!Message.BackendResult || Message.BackendResult.Status === "completed"));
						const AnswerRefs=Source?.Sources ?? answer_sources(Messages,Message);
						const Navigation=WorkUser && !WorkTask && Message.CompletionStatus==="completed" && Message.Phase!=="commentary" &&
							(!Message.BackendResult || Message.BackendResult.Status==="completed") ?
							math_navigation(OriginalText,WorkUser,AnswerRefs,Output) : undefined;
						const Plan=reading_plan(WorkUser?.Text??"",Output.Spec,Navigation?.Applications,Navigation?.Edges);
						const Active = () => RenderScope === this.draft_scope() && RenderSessionId === this.Owner.Session.Id && this.Owner.Session.Messages.some(M => M.Id === Message.Id && M.Text === OriginalText);
						const Correct = WorkUser && !WorkUser.Task && !WorkUser.Quote ? () =>
						{
							if(!Active() || this.input_blocked()) { return; }
							this.sync_draft();
							if(this.Input.value || this.Owner.AnswerQuote || this.DraftRestore || this.DraftBlocked || this.SendingDraft || this.EditingId) { new Notice("请先处理已有草稿或引用，再重新定位"); return; }
							this.Input.value = "上次解释的位置不对，请按本轮重新指定的位置或选段回答：\n" + WorkUser.Text;
							this.composer_input_changed(); this.refresh();
							if(this.ComposePanel) { reveal_sidebar_panel(this.ComposePanel); }
							new Notice("原问题已放回草稿。请到正确位置或选段，核对上下文后再提问。");
						} : undefined;
						if(Correct && WorkUser?.Context?.Mapping === "仅位置" && !Output.Spec?.focus?.some(F => F.quote) && Message.CompletionStatus === "completed" && Message.Phase !== "commentary" && (Source?.Sources ?? answer_sources(Messages, Message)).some(R => R.Kind === "tool-read"))
						{
							const Button = Card.createEl("button", { text: "不是这里", cls: "codex-focus-correct", attr: { type: "button" } });
							Button.addEventListener("click",Correct);
						}
						if(Output.Status !== "none")
						{
							const Refs = structuredClone(AnswerRefs);
							const Contexts = interactive_contexts(Messages, Message);
							const Dispose = await render_interactive(Card, Body, OriginalText, Output, {
								Scope: RenderScope, SessionId: RenderSessionId, MessageId: Message.Id, Contexts, Sources: Refs, Storage: localStorage, Active,
								MathLinks:Navigation?.Links, Applications:Navigation?.Applications,
								Plan,Check:(Goal,Fact)=>{ if(Active()) { this.Owner.open_check(Goal,Fact); } },
								Markdown: async (Text, Root) => { await MarkdownRenderer.render(this.app, Text, Root, Path, RenderComponent); bind_sidebar_links(Root, RenderComponent, this.LinkPreview, Path, Moved || Missing); },
								OpenSource: async (Ref, Button) => { this.LinkPreview.source(Ref, Button); return ""; },
								Locate: Ref =>
								{
									if(!Active()) { return; }
									void open_source(this.app,Ref).then(T =>
									{
										if(T.Status === "exact" && T.Line !== undefined) { this.Owner.Capture.highlight(T.Path,T.Line); }
										else if(T.Status !== "exact") { new Notice(T.Message); }
									}).catch(E => new Notice(error_text(E)));
								},
								Recheck: WorkUser?.Context?.Mapping === "仅位置" && Refs.some(R => R.Kind === "tool-read" && R.PathExact && R.Path === WorkUser.Context?.Path && R.Range && R.Anchor && R.Range.To - R.Range.From > R.Anchor.length) ? Q => recheck_read(this.app,Refs,WorkUser.Context!.Path,Q) : undefined,
								Correct,
								FocusRenderer: () =>
								{
									const View = new Component(); View.load();
									return { render: (Text, Root) => MarkdownRenderer.render(this.app, Text, Root, Path, View), dispose: () => View.unload() };
								},
								Copy: async Text => { if(!navigator.clipboard?.writeText) { throw Error("当前环境无法访问剪贴板"); } await navigator.clipboard.writeText(Text); },
								Followup: (Question, Selection) =>
								{
									if(!Active() || this.input_blocked() || this.Owner.BackendSaveBlocked) { return; }
									this.sync_draft();
									if(this.Input.value.trim() || this.Owner.AnswerQuote || this.DraftRestore || this.DraftBlocked) { new Notice("请先处理当前草稿或引用, 再带入交互追问"); return; }
									this.Owner.AnswerQuote = answer_quote(RenderSessionId, Message.Id, Selection, OriginalText, "completed", { SourcePath: Path, SourceReferences: Refs });
									this.SelectedAnswer = null; this.Input.value = Question; this.save_draft(); this.refresh();
									if(this.ComposePanel) { reveal_sidebar_panel(this.ComposePanel); } this.Input.focus();
								}
							});
							RenderComponent.register(Dispose);
						}
						if(WorkUser && Navigation)
						{
							proof_actions(Card,WorkUser,OriginalText,(Text,Origin)=>{
								if(Active()) { this.Owner.open_proof(Text,Origin); }
							});
							if(Plan!=="plain" && !Navigation.Applications.length)
							{
								reader_verdict(Card,WorkUser,(Goal,Given)=>{ if(Active()) { this.Owner.open_check(Goal,Given); } });
							}
							const Refs=AnswerRefs;
							bind_math_navigation(Body,OriginalText,WorkUser,Refs,(Route,Index,Trigger)=>{
								if(Active()) { this.LinkPreview.trail(Route,Index,Trigger); }
							},VerifiedLinks,Navigation,Plan);
							if(WorkUser.Reading)
							{
								bind_pdf_pages(Body,WorkUser,Refs,(Ref,Trigger,Range)=>{
									if(Active()) { this.LinkPreview.source(Ref,Trigger,Range); }
								});
							}
						}
					}
				}
			}
			else
			{
				Body.setText(Message.Task ? question_label(Message.Task) : Message.Text);
			}
			if(Ledger)
			{
				const Scope = this.draft_scope(), SessionId = this.Owner.Session.Id;
				const Delivery = Sent ? "submitted" : Operation?.Attempted === false || Operation && ["local", "queued", "received"].includes(Operation.Status) ? "prepared" : "unknown";
				const Label = Message.ContextLabel, Path = Message.Context?.Path;
				const Hint = Path && Label?.startsWith(Path) ? Label.slice(Path.length).replace(/^[ ·/]+/, "") : Label;
				render_input_ledger(Card, Ledger, { Messages: this.Owner.Session.Messages, Identity: { Scope: Ledger.Identity?.Scope ?? Scope, SessionId, OperationId: Message.OperationId ?? "" }, NavigationScope: Scope, Delivery,
					Compact: { Context: Label, Hint: Hint?.replace(/ · 仅位置$/,"") },
					Reveal: Target => { if(Target.Scope === this.draft_scope() && Target.SessionId === this.Owner.Session.Id) { void this.reveal_message(Target.MessageId); } } });
			}
			if(Unanswered)
			{
				const Refs=Source?.Sources ?? answer_sources(Messages, Message);
				const Reading=reading_details(Message,Refs,T=>this.attach_read_page(Message,T,RenderScope,RenderSessionId));
				if(Reading) { render_sources(this.app,Card,Refs,(Ref,Button)=>this.LinkPreview.source(Ref,Button),Reading); }
			}
			if(Message.Role === "assistant")
			{
				const Refs=Source?.Sources ?? answer_sources(Messages, Message);
				const User=!Live && Message.Phase!=="commentary" && Message.TurnId ?
					Messages.find(M=>M.Role==="user" && M.TurnId===Message.TurnId) : undefined;
				const Reading=User ? reading_details(User,Refs,T=>this.attach_read_page(User,T,RenderScope,RenderSessionId)) : undefined;
				render_sources(this.app,Card,Refs,(Ref,Button)=>this.LinkPreview.source(Ref,Button),Reading);
				const Related = Followups.get(Message.Id);
				if(Related)
				{
					const Chain = Card.createEl("details", { cls: "codex-followup-chain" }); Chain.createEl("summary", { text: "追问关联" });
					if(Related.ParentId) { attach_followup_comparison(Chain, this.app, RenderComponent, Message, this.Owner, Source?.Path ?? source_path(Messages, Message), () => this.Opened && RenderScope === this.draft_scope() && RenderSessionId === this.Owner.Session.Id); }
					const Label = (Id: string) => { const M = this.Owner.Session.Messages.find(M => M.Id === Id); return M ? " · " + message_label(M) : ""; };
					if(Related.RootId !== Message.Id) { this.button(Chain, "原始说明" + Label(Related.RootId), () => Navigate(Related.RootId)); }
					if(Related.ParentId && Related.ParentId !== Related.RootId) { this.button(Chain, "上次引用的回答" + Label(Related.ParentId), () => Navigate(Related.ParentId!)); }
					if(Related.LatestId && Related.LatestId !== Message.Id) { this.button(Chain, (Related.LatestUnknown ? "最近历史说明 (完成状态未知)" : "最新整合说明") + Label(Related.LatestId), () => Navigate(Related.LatestId!)); }
				}
			}
			return { Element: Card, Dispose: () => RenderComponent.unload(), ...(Live?{SetText:(Text:string)=>{Message.Text=Text;Stream?.set(Text);}}:{}) };
		}
		catch(ErrorValue) { RenderComponent.unload(); throw ErrorValue; }
	}
	private async render_pending_save(Value: SidebarOwner["PendingBackendSaves"][number]): Promise<MessageNode>
	{
		const Element = this.MessagesElement.ownerDocument.createElement("div"); Element.className = "codex-message codex-pending-backend-save";
		Element.dataset.pendingSaveKey = Value.Key;
		Element.createDiv({ cls: "codex-message-label", text: "回答已收到, 尚未保存", attr: { role: "status" } });
		Element.createDiv({ cls: "codex-pending-save-status", text: Value.Saving ? "正在重试保存; 不会重新提交推理" : "可阅读、复制已收到正文; 请重试保存后再发送或采用修改稿" });
		const Status = ({ completed: "完整正文", partial: "部分正文", unknown: "未知", refused: "拒绝", failed: "失败", cancelled: "已取消" } as Record<string, string>)[Value.Status] ?? "未知";
		Element.createDiv({ cls: "codex-message-context", text: `服务端结果: ${Status}; 本机保存: 未确认` });
		const ErrorElement = Element.createDiv({ cls: "codex-save-error", text: Value.Error?.slice(0, 2000) ?? "" }); ErrorElement.hidden = !Value.Error;
		const RenderComponent = new Component(); RenderComponent.load();
		const Body = Element.createDiv({ cls: "codex-unsaved-body markdown-rendered" });
		try
		{
			if(safe_math_markdown(Value.Text))
			{
				await MarkdownRenderer.render(this.app, Value.Text || "未收到正文", Body, "", RenderComponent);
				bind_sidebar_links(Body, RenderComponent, this.LinkPreview, "");
			}
			else { Body.createDiv({ cls: "codex-message-context", text: "为避免执行嵌入内容, 此段按原文展示" }); Body.createEl("pre", { text: Value.Text }); }
		}
		catch(ErrorValue) { Body.empty(); Body.createDiv({ text: "数学排版暂时失败, 原正文保留: " + error_text(ErrorValue) }); Body.createEl("pre", { text: Value.Text }); }
		const Actions = Element.createDiv({ cls: "codex-edit-actions" });
		this.button(Actions, "复制未保存正文", () =>
		{
			if(!navigator.clipboard?.writeText) { new Notice("当前环境无法访问剪贴板, 请选中文字后使用系统复制"); return; }
			void navigator.clipboard.writeText(Value.Text).catch(() => new Notice("复制失败, 请使用系统复制"));
		});
		const Retry = this.button(Actions, "重试保存", () =>
		{
			Retry.disabled = true;
			void this.Owner.retry_backend_saves().catch(E => new Notice(error_text(E))).finally(() => { Retry.disabled = false; this.refresh(); });
		});
		Retry.disabled = Value.Saving;
		Retry.classList.add("codex-pending-save-retry");
		return { Element, Dispose: () => RenderComponent.unload() };
	}
	private refresh_pending_save_statuses(): void
	{
		if(!this.MessagesElement) { return; }
		const Values = new Map((this.Owner.PendingBackendSaves ?? []).map(V => [V.Key, V]));
		for(const Root of this.MessagesElement.querySelectorAll<HTMLElement>("[data-pending-save-key]"))
		{
			const Value = Values.get(Root.dataset.pendingSaveKey ?? ""); if(!Value) { continue; }
			Root.querySelector<HTMLElement>(".codex-pending-save-status")?.setText(Value.Saving ? "正在重试保存; 不会重新提交推理" : "可阅读、复制已收到正文; 请重试保存后再发送或采用修改稿");
			const ErrorElement = Root.querySelector<HTMLElement>(".codex-save-error"); if(ErrorElement) { ErrorElement.setText(Value.Error?.slice(0, 2000) ?? ""); ErrorElement.hidden = !Value.Error; }
			const Retry = Root.querySelector<HTMLButtonElement>(".codex-pending-save-retry"); if(Retry) { Retry.disabled = Value.Saving; }
		}
	}
	private reading_context(): string { return JSON.stringify([this.draft_scope(), this.Owner.Session.Id]); }
	private refresh_reading_returns(): void
	{
		const Target = this.ReadingNavigation.target(this.reading_context());
		for(const Button of this.MessagesElement.querySelectorAll<HTMLButtonElement>(".codex-reading-return"))
		{
			Button.hidden = !Target; Button.textContent = "返回刚才阅读处" + (Target ? " · " + Target.Label.slice(0, 32) : "");
			Button.parentElement?.classList.toggle("codex-reading-active", !!Target);
		}
		this.MessageList?.reanchor();
	}
	private capture_reading(): ReadingPosition | undefined
	{
		const Scope = this.draft_scope(), SessionId = this.Owner.Session.Id;
		if(this.MountedReading?.Scope !== Scope || this.MountedReading.Context !== JSON.stringify([this.draft_scope(), SessionId])) { return undefined; }
		const Bounds = this.MessagesElement.getBoundingClientRect();
		const Card = [...this.MessagesElement.querySelectorAll<HTMLElement>("[data-message-id]")].find(E => E.getBoundingClientRect().bottom > Bounds.top && E.getBoundingClientRect().top < Bounds.bottom);
		const Message = Card && this.Owner.Session.Messages.find(M => M.Id === Card.dataset.messageId);
		if(!Card || !Message) { return undefined; }
		const Body = Card.querySelector<HTMLElement>(".codex-message-body"), Key = JSON.stringify([this.draft_scope(), SessionId]) + ":" + Message.Id;
		const Node = Body && [...Body.querySelectorAll<HTMLElement>("[data-codex-answer-block]")].find(E => E.getBoundingClientRect().bottom > Bounds.top);
		const Block = Body && Node ? capture_reading_block(Body, Node, Message.Text, Key) : undefined;
		return { Scope, SessionId, MessageId: Message.Id, Label: message_label(Message), Offset: (Block ? Node! : Card).getBoundingClientRect().top - Bounds.top, ...(Block ? { Block } : {}) };
	}
	private async return_reading(): Promise<void>
	{
		const Context = this.reading_context(), Target = this.ReadingNavigation.target(Context);
		if(!Target) { return; }
		if(Target.Scope !== this.draft_scope() || Target.SessionId !== this.Owner.Session.Id) { this.ReadingNavigation.discard(Context); this.refresh_reading_returns(); return; }
		await this.navigate_reading(Target.MessageId, undefined, Target);
	}
	private async reveal_message(Id: string, Quote?: AnswerQuote): Promise<void> { await this.navigate_reading(Id, Quote); }
	private async navigate_reading(Id: string, Quote?: AnswerQuote, ReturnTarget?: ReadingPosition): Promise<void>
	{
		const SessionId = this.Owner.Session.Id, Scope = this.draft_scope(), RenderScope = Scope, ReadingContext = this.reading_context();
		const Allowed = () => !Quote || Quote.MessageId === Id && inherited_quote_session(this.Owner.Session, this.Owner.State.Sessions ?? [], Quote.SessionId);
		if(!Allowed()) { new Notice("引用属于原会话, 未跳到当前会话的同名消息"); return; }
		const Ticket = this.ReadingNavigation.begin(ReadingContext, this.capture_reading()), Context = JSON.stringify([RenderScope, SessionId]);
		const Previous = this.MountedReading?.Context === Context && this.MountedReading.Scope === Scope ? this.MountedReading.Window : this.HistoryWindow.snapshot(Context);
		this.ActiveNavigation = Ticket;
		const SameContext = () => this.Opened && this.Owner.Session.Id === SessionId && Scope === this.draft_scope();
		const Deleted = () => this.Owner.State.DeletedSessionIds?.includes(SessionId) || this.Owner.State.DeletedMessages?.some(M => M.SessionId === SessionId && M.MessageId === Id);
		const Current = () => SameContext() && this.ReadingNavigation.current(Ticket, this.reading_context()) && Allowed() && !Deleted();
		let Focused = false, Committed = false;
		try
		{
			try { await this.Owner.ensure_session_history?.(SessionId); }
			catch(ErrorValue) { if(Current()) { new Notice("原消息尚未读完整: " + error_text(ErrorValue)); } return; }
			if(!Current()) { return; }
			await this.RenderingDone;
			if(!Current()) { return; }
			if(!this.HistoryWindow.focus(Context, this.Owner.Session.Messages, Id))
			{
				if(ReturnTarget) { this.ReadingNavigation.discard(ReadingContext); this.refresh_reading_returns(); }
				new Notice("本会话没有这条原消息, 未跳转其他会话或补造内容"); return;
			}
			Focused = true; this.Version++; this.LastRendered = "";
			await this.render_messages();
			if(!Current()) { return; }
			const Message = this.Owner.Session.Messages.find(M => M.Id === Id);
			if(!Message) { return; }
			let Exact = false;
			const Resolve = (Card: HTMLElement): HTMLElement | null =>
			{
				const Body = Card.querySelector<HTMLElement>(".codex-message-body"), Live = this.Owner.Session.Messages.find(M => M.Id === Id);
				if(!SameContext() || !Live || Deleted()) { return null; }
				if(!Body) { return Card; }
				const Node = ReturnTarget?.Block ? locate_reading_block(Body, ReturnTarget.Block, Live.Text, Context + ":" + Id) : Quote && Quote.SourceVersion === Quote.SelectedBlocks?.SourceVersion ? locate_answer_blocks(Body, Quote.SelectedBlocks, Quote.SessionId, Id, Live.Text, Context + ":" + Id)[0] : null;
				Exact = !!Node; return Node ?? Card;
			};
			if(!this.MessageList?.reveal(Id, Resolve, ReturnTarget ? ReturnTarget.Block ? ReturnTarget.Offset : 0 : Math.max(0, this.MessagesElement.clientHeight / 2 - 30))) { return; }
			// A missing block falls back to the message start, not an unrelated pixel offset.
			if(ReturnTarget?.Block && !Exact) { this.MessageList.reveal(Id, Card => Card, 0); }
			if((Quote || ReturnTarget?.Block) && !Exact) { new Notice("已返回原消息; 原文或精确块映射无法核验, 未猜测局部位置"); }
			if(ReturnTarget) { this.ReadingNavigation.exchange(Ticket); } else { this.ReadingNavigation.commit(Ticket); }
			Committed = true; this.refresh_reading_returns();
		}
		finally
		{
			if(this.ActiveNavigation === Ticket)
			{
				this.ActiveNavigation = null;
				if(!Committed && Focused && SameContext()) { this.HistoryWindow.restore(Context, Previous); this.Version++; this.LastRendered = ""; this.refresh(); }
			}
		}
	}

	private refresh_completion(): void
	{
		const Proposal = this.Owner.Inline.get_suggestion();
		const Signature = JSON.stringify(Proposal ? [Proposal.Path, Proposal.Text] : null);
		if(this.CompletionElement.dataset.signature === Signature)
		{
			return;
		}
		this.CompletionElement.dataset.signature = Signature;
		this.CompletionElement.empty();
		this.CompletionElement.hidden = !Proposal;
		if(!Proposal)
		{
			return;
		}
		this.CompletionElement.createEl("strong", { text: "待确认补全" });
		this.CompletionElement.createDiv({ cls: "codex-message-context", text: Proposal.Path });
		this.CompletionElement.createEl("pre", { text: Proposal.Text });
		const Actions = this.CompletionElement.createDiv({ cls: "codex-edit-actions" });
		this.button(Actions, "确认插入", () =>
		{
			if(!this.Owner.Inline.accept(Proposal.View))
			{
				new Notice("建议已失效, 请在笔记中重新请求补全");
			}
			this.refresh();
		}).addClass("mod-cta");
		this.button(Actions, "取消", () => { this.Owner.Inline.dismiss_suggestion(Proposal.View); this.refresh(); });
	}

	async onClose(): Promise<void>
	{
		close_focus(this.MessagesElement?.parentElement);
		this.save_draft();
		this.LinkPreview.close();
		this.ExplanationBar?.dispose(); this.ExplanationBar = null;
		this.ContextPanel?.hide(); this.ContextPanel = null;
		this.ReleaseFooter?.(); this.ReleaseFooter = null;
		this.Opened = false; this.Updates.reset();
		this.ReadingNavigation.clear(); this.ActiveNavigation = null; this.PendingSaveKeys.clear();
		this.MountedReading = null;
		this.Version++;
		if(this.RenderTimer)
		{
			clearTimeout(this.RenderTimer);
			this.RenderTimer = null;
		}
		if(this.ActivityTimer)
		{
			clearInterval(this.ActivityTimer);
			this.ActivityTimer = null;
		}
		this.MessageList?.dispose(); this.MessageList = null; this.HistoryWindow.clear(); this.HistoryStates.clear(); this.ContextKey = ""; this.ContextValue = undefined; this.QuoteValue = undefined;
		this.Owner.refresh();
	}

}
