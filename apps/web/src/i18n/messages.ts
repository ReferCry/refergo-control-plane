export type Locale = "en" | "es";

export type DomainTermKey = "Yape" | "Plin" | "Shalom" | "Olva" | "DNI";

export interface Messages {
  app: {
    title: string;
    subtitle: string;
    loadingWorkspace: string;
    bootstrapErrorTitle: string;
    retryButton: string;
    pollingActive: string;
    pollingPaused: string;
    lastSynced: string;
    openAuditLog: string;
    emptyState: string;
    requestIdLabel: string;
    dismiss: string;
    refresh: string;
    errorGeneric: string;
    rateLimitedTitle: string;
    unavailableTitle: string;
    retryingIn: string;
    navLabel: string;
    tabs: {
      overview: string;
      triage: string;
      orders: string;
      deliveries: string;
      agencies: string;
      payments: string;
    };
  };
  banner: {
    demoMode: string;
    expiresIn: string;
    expired: string;
    syntheticNotice: string;
    resetWorkspace: string;
    resetting: string;
    resetSuccess: string;
    resetError: string;
    languageLabel: string;
    auditLog: string;
  };
  checklist: {
    title: string;
    subtitle: string;
    dismiss: string;
    step1Title: string;
    step1Body: string;
    step2Title: string;
    step2Body: string;
    step3Title: string;
    step3Body: string;
    doneLabel: string;
    domainTermsLabel: string;
  };
  tooltips: Record<DomainTermKey, string>;
  overview: {
    title: string;
    ordersCount: string;
    activeTakeovers: string;
    openEscalations: string;
    unresolvedDeliveries: string;
    rateLimitsTitle: string;
    bucketDateLabel: string;
    aiTurns: string;
    audioTurns: string;
    realDniLookups: string;
    waOutboundMsgs: string;
    latestSyncTitle: string;
    noSyncRun: string;
    syncAdded: string;
    syncUpdated: string;
    syncAbortedReason: string;
  };
  orders: {
    title: string;
    subtitle: string;
    syntheticBadge: string;
    columns: {
      order: string;
      courier: string;
      status: string;
      dni: string;
      phones: string;
      total: string;
      created: string;
    };
    totalCount: string;
    empty: string;
  };
  triage: {
    escalationsTitle: string;
    escalationsSubtitle: string;
    sessionsTitle: string;
    sessionsSubtitle: string;
    filterStatus: string;
    filterCategory: string;
    allStatuses: string;
    allCategories: string;
    notePlaceholder: string;
    markHandled: string;
    dismissEscalation: string;
    resolutionNoteLabel: string;
    extend30m: string;
    releaseLock: string;
    lockedUntil: string;
    unpaused: string;
    overrideExtended: string;
    overrideReleased: string;
    overrideBaseline: string;
    emptyEscalations: string;
    emptySessions: string;
    leadProfileLabel: string;
    conflictBanner: string;
    actionSuccess: string;
  };
  deliveries: {
    title: string;
    subtitle: string;
    markResolved: string;
    resolvedLabel: string;
    unresolvedLabel: string;
    notePlaceholder: string;
    workflowLabel: string;
    nodeLabel: string;
    retriesLabel: string;
    empty: string;
    actionSuccess: string;
  };
  agencies: {
    title: string;
    subtitle: string;
    searchPlaceholder: string;
    brandLabel: string;
    allBrands: string;
    missingCoords: string;
    needsReview: string;
    includeInactive: string;
    rankFromLabel: string;
    coordPlaceholderLat: string;
    coordPlaceholderLng: string;
    applyCoords: string;
    clearCoords: string;
    useLimaPreset: string;
    useTrujilloPreset: string;
    totalMatches: string;
    missingCoordsBadge: string;
    needsReviewBadge: string;
    inactiveBadge: string;
    activeBadge: string;
    distanceLabel: string;
    noCoordsDistance: string;
    invalidCoordsError: string;
    empty: string;
    syncRunsTitle: string;
    syncRunsSubtitle: string;
    syncFetched: string;
    syncAdded: string;
    syncUpdated: string;
    syncMissingStreak: string;
    syncAbortReason: string;
    syncEmpty: string;
    previousPage: string;
    nextPage: string;
    showingRange: string;
    ofTotal: string;
  };
  audit: {
    title: string;
    subtitle: string;
    close: string;
    empty: string;
    beforeState: string;
    afterState: string;
    requestId: string;
    entity: string;
    countLabel: string;
  };
  payments: {
    title: string;
    subtitle: string;
    disabledTitle: string;
    disabledBody: string;
    fixtureNotice: string;
    verifyButton: string;
    rejectButton: string;
    reasonPlaceholder: string;
    reasonRequired: string;
    versionLabel: string;
    orderLabel: string;
    operationCodeLabel: string;
    rejectionReasonLabel: string;
    empty: string;
    actionSuccess: string;
    conflictNote: string;
  };
}

export const MESSAGES: Record<Locale, Messages> = {
  en: {
    app: {
      title: "ReferGo Control Plane",
      subtitle: "WhatsApp B2B Operations Sandbox",
      loadingWorkspace: "Initializing isolated sandbox workspace...",
      bootstrapErrorTitle: "Unable to initialize sandbox session",
      retryButton: "Retry",
      pollingActive: "Live · 10s poll",
      pollingPaused: "Paused (tab hidden)",
      lastSynced: "Updated",
      openAuditLog: "Audit Log",
      emptyState: "No records found.",
      requestIdLabel: "Request ID",
      dismiss: "Dismiss",
      refresh: "Refresh",
      errorGeneric: "Request failed. Please try again.",
      rateLimitedTitle: "Rate limit reached",
      unavailableTitle: "Service temporarily unavailable",
      retryingIn: "Retry after",
      navLabel: "Workspace sections",
      tabs: {
        overview: "Overview",
        triage: "Triage & Locks",
        orders: "Orders",
        deliveries: "Failed Deliveries",
        agencies: "Agencies & Sync",
        payments: "Payment Reviews",
      },
    },
    banner: {
      demoMode: "Demo Mode — Isolated Session",
      expiresIn: "Expires in",
      expired: "Expired",
      syntheticNotice: "SYNTHETIC TEST FIXTURE — NO REAL PII",
      resetWorkspace: "Reset Workspace",
      resetting: "Resetting...",
      resetSuccess: "Workspace overlays reset to baseline.",
      resetError: "Could not reset workspace.",
      languageLabel: "Language",
      auditLog: "Audit Log",
    },
    checklist: {
      title: "Recruiter Quickstart Checklist",
      subtitle: "Three safe actions to test sandbox isolation, locks, and geospatial queries.",
      dismiss: "Dismiss",
      step1Title: "1. Triage an AI escalation & test 30m takeover lock",
      step1Body:
        "Extend the 45m-locked session to verify GREATEST() preserves it, release it, and handle an OPEN escalation.",
      step2Title: "2. Audit a failed delivery & inspect sync breaker",
      step2Body:
        "Resolve an unresolved delivery error and check the aborted_circuit_breaker diff summary in Agencies & Sync.",
      step3Title: "3. Run accent-insensitive agency search & GPS ranking",
      step3Body:
        "Search 'tupac' or 'miraflores', toggle Missing Coordinates, and rank Shalom/Olva branches by Haversine distance.",
      doneLabel: "Done",
      domainTermsLabel: "Peru domain terms:",
    },
    tooltips: {
      Yape: "Yape — Peruvian instant mobile wallet (BCP).",
      Plin: "Plin — Peruvian interbank instant mobile wallet.",
      Shalom: "Shalom — Peruvian domestic parcel courier network.",
      Olva: "Olva — Olva Courier, Peruvian domestic parcel network.",
      DNI: "DNI — Documento Nacional de Identidad (Peruvian 8-digit national ID).",
    },
    overview: {
      title: "Operational Snapshot",
      ordersCount: "Synthetic Demo Orders",
      activeTakeovers: "Active Takeover Locks",
      openEscalations: "Open Escalations",
      unresolvedDeliveries: "Unresolved Deliveries",
      rateLimitsTitle: "Daily Rate Limits",
      bucketDateLabel: "America/Lima date",
      aiTurns: "AI Turns",
      audioTurns: "Audio Turns",
      realDniLookups: "DNI Lookups",
      waOutboundMsgs: "WA Outbound Msgs",
      latestSyncTitle: "Latest Agency Sync Run",
      noSyncRun: "No sync runs recorded yet.",
      syncAdded: "Added",
      syncUpdated: "Updated",
      syncAbortedReason: "Abort reason",
    },
    orders: {
      title: "Synthetic Demo Orders",
      subtitle: "Read-only baseline records (is_demo = true) with raw_payload omitted.",
      syntheticBadge: "DEMO ONLY",
      columns: {
        order: "Order",
        courier: "Courier Branch",
        status: "Status",
        dni: "DNI",
        phones: "Masked Phones",
        total: "Total (PEN)",
        created: "Created",
      },
      totalCount: "Total demo orders",
      empty: "No synthetic demo orders available.",
    },
    triage: {
      escalationsTitle: "AI Advisor Escalations",
      escalationsSubtitle: "Per-session overlay triage (OPEN → HANDLED | DISMISSED).",
      sessionsTitle: "Bot Sessions & Human Takeover Locks",
      sessionsSubtitle:
        "30-minute lock using GREATEST() with audited RELEASE masking. Keys are opaque AES-256-GCM tokens.",
      filterStatus: "Status",
      filterCategory: "Category",
      allStatuses: "All statuses",
      allCategories: "All categories",
      notePlaceholder: "Optional resolution note (max 500 chars)",
      markHandled: "Mark Handled",
      dismissEscalation: "Dismiss",
      resolutionNoteLabel: "Note",
      extend30m: "Extend +30m",
      releaseLock: "Release",
      lockedUntil: "Locked until",
      unpaused: "Bot active (unpaused)",
      overrideExtended: "EXTEND override",
      overrideReleased: "RELEASE override",
      overrideBaseline: "Baseline",
      emptyEscalations: "No escalations match the selected filters.",
      emptySessions: "No bot sessions found.",
      leadProfileLabel: "Lead",
      conflictBanner: "Conflict detected (409) — record already changed.",
      actionSuccess: "Updated successfully.",
    },
    deliveries: {
      title: "Failed Deliveries Audit",
      subtitle: "Resolve webhook, LLM, or template failures in your isolated session overlay.",
      markResolved: "Mark Resolved",
      resolvedLabel: "Resolved",
      unresolvedLabel: "Unresolved",
      notePlaceholder: "Optional resolution note (max 500 chars)",
      workflowLabel: "Workflow",
      nodeLabel: "Node",
      retriesLabel: "Retries",
      empty: "No failed delivery records found.",
      actionSuccess: "Failed delivery marked as resolved.",
    },
    agencies: {
      title: "Courier Agencies Explorer",
      subtitle: "Accent-insensitive search and SQL Haversine ranking across Shalom & Olva branches.",
      searchPlaceholder: "Search branch, district, address, or code (e.g., tupac, miraflores)...",
      brandLabel: "Brand",
      allBrands: "All brands",
      missingCoords: "Missing Coordinates",
      needsReview: "Needs Review",
      includeInactive: "Include Inactive",
      rankFromLabel: "Haversine Origin",
      coordPlaceholderLat: "Latitude (-90 to 90)",
      coordPlaceholderLng: "Longitude (-180 to 180)",
      applyCoords: "Rank by GPS",
      clearCoords: "Clear GPS",
      useLimaPreset: "Lima Center",
      useTrujilloPreset: "Trujillo Plaza",
      totalMatches: "Matching agencies",
      missingCoordsBadge: "Missing GPS",
      needsReviewBadge: "Needs Review",
      inactiveBadge: "Inactive",
      activeBadge: "Active",
      distanceLabel: "km",
      noCoordsDistance: "No GPS",
      invalidCoordsError: "Provide both valid latitude (-90..90) and longitude (-180..180).",
      empty: "No courier branches match the current filters.",
      syncRunsTitle: "Agency Sync Runs",
      syncRunsSubtitle: "Historical directory sync audits including circuit-breaker aborts.",
      syncFetched: "Fetched",
      syncAdded: "Added",
      syncUpdated: "Updated",
      syncMissingStreak: "Missing streak",
      syncAbortReason: "Abort reason",
      syncEmpty: "No agency sync runs found.",
      previousPage: "Previous",
      nextPage: "Next",
      showingRange: "Showing",
      ofTotal: "of",
    },
    audit: {
      title: "Session Audit Log",
      subtitle: "Append-only mutations scoped strictly to your isolated demo session.",
      close: "Close",
      empty: "No mutations recorded in this session yet.",
      beforeState: "Before State",
      afterState: "After State",
      requestId: "Request ID",
      entity: "Entity",
      countLabel: "Entries",
    },
    payments: {
      title: "Synthetic Payment Receipt Reviews",
      subtitle: "Additive refergo_ops queue for Yape & Plin verification with CAS concurrency control.",
      disabledTitle: "Payment reviews feature is disabled",
      disabledBody:
        "Routes stay registered in OpenAPI 3.1 and return 404 Problem Details when ENABLE_PAYMENT_REVIEWS=false.",
      fixtureNotice: "SYNTHETIC TEST FIXTURE — NO REAL PII",
      verifyButton: "Verify",
      rejectButton: "Reject as Fraud",
      reasonPlaceholder: "Required rejection reason (1–500 chars)...",
      reasonRequired: "Enter a rejection reason before marking as fraud.",
      versionLabel: "Version",
      orderLabel: "Order ID",
      operationCodeLabel: "Operation Code",
      rejectionReasonLabel: "Rejection Reason",
      empty: "No payment review fixtures in this session.",
      actionSuccess: "Payment review status updated.",
      conflictNote: "Stale version or duplicate transition (409 Conflict).",
    },
  },
  es: {
    app: {
      title: "ReferGo — Panel de Control",
      subtitle: "Entorno de Operaciones B2B por WhatsApp",
      loadingWorkspace: "Inicializando sesión de pruebas aislada...",
      bootstrapErrorTitle: "No se pudo inicializar la sesión de demostración",
      retryButton: "Reintentar",
      pollingActive: "En vivo · cada 10s",
      pollingPaused: "Pausado (pestaña oculta)",
      lastSynced: "Actualizado",
      openAuditLog: "Auditoría",
      emptyState: "No se encontraron registros.",
      requestIdLabel: "ID de solicitud",
      dismiss: "Ocultar",
      refresh: "Actualizar",
      errorGeneric: "La solicitud falló. Intente nuevamente.",
      rateLimitedTitle: "Límite de solicitudes alcanzado",
      unavailableTitle: "Servicio temporalmente no disponible",
      retryingIn: "Reintentar en",
      navLabel: "Secciones del panel",
      tabs: {
        overview: "Resumen",
        triage: "Triaje y Bloqueos",
        orders: "Pedidos",
        deliveries: "Entregas Fallidas",
        agencies: "Agencias y Sincr.",
        payments: "Revisión de Pagos",
      },
    },
    banner: {
      demoMode: "Modo Demo — Sesión Aislada",
      expiresIn: "Expira en",
      expired: "Expirada",
      syntheticNotice: "DATOS SINTÉTICOS DE PRUEBA — SIN PII REAL",
      resetWorkspace: "Reiniciar Espacio",
      resetting: "Reiniciando...",
      resetSuccess: "Cambios de sesión restablecidos al estado base.",
      resetError: "No se pudo reiniciar el espacio.",
      languageLabel: "Idioma",
      auditLog: "Auditoría",
    },
    checklist: {
      title: "Guía Rápida para Evaluadores",
      subtitle: "Tres pasos seguros para probar aislamiento, bloqueos y búsqueda geoespacial.",
      dismiss: "Ocultar",
      step1Title: "1. Atienda una escalación y pruebe el bloqueo de 30m",
      step1Body:
        "Extienda la sesión bloqueada 45m para verificar GREATEST(), libérela y marque una escalación OPEN.",
      step2Title: "2. Audite una entrega fallida y el disyuntor de sincronización",
      step2Body:
        "Resuelva un error de entrega y revise el resumen aborted_circuit_breaker en Agencias y Sincr.",
      step3Title: "3. Búsqueda sin acentos y ordenamiento GPS",
      step3Body:
        "Busque 'tupac' o 'miraflores', active Sin Coordenadas y ordene sucursales Shalom/Olva por Haversine.",
      doneLabel: "Hecho",
      domainTermsLabel: "Términos locales (Perú):",
    },
    tooltips: {
      Yape: "Yape — Billetera móvil instantánea del Perú (BCP).",
      Plin: "Plin — Billetera móvil interbancaria instantánea del Perú.",
      Shalom: "Shalom — Red peruana de envíos y paquetería nacional.",
      Olva: "Olva — Olva Courier, red peruana de mensajería y encomiendas.",
      DNI: "DNI — Documento Nacional de Identidad (8 dígitos en Perú).",
    },
    overview: {
      title: "Panorama Operativo",
      ordersCount: "Pedidos Demo Sintéticos",
      activeTakeovers: "Bloqueos Humanos Activos",
      openEscalations: "Escalaciones Abiertas",
      unresolvedDeliveries: "Entregas Sin Resolver",
      rateLimitsTitle: "Límites Diarios",
      bucketDateLabel: "Fecha America/Lima",
      aiTurns: "Turnos IA",
      audioTurns: "Turnos Audio",
      realDniLookups: "Consultas DNI",
      waOutboundMsgs: "Mensajes WA Salientes",
      latestSyncTitle: "Última Sincronización de Agencias",
      noSyncRun: "Aún no hay ejecuciones de sincronización.",
      syncAdded: "Agregadas",
      syncUpdated: "Actualizadas",
      syncAbortedReason: "Motivo de aborto",
    },
    orders: {
      title: "Pedidos Demo Sintéticos",
      subtitle: "Registros base de solo lectura (is_demo = true) sin raw_payload.",
      syntheticBadge: "SOLO DEMO",
      columns: {
        order: "Pedido",
        courier: "Agencia",
        status: "Estado",
        dni: "DNI",
        phones: "Teléfonos Enmascarados",
        total: "Total (PEN)",
        created: "Creado",
      },
      totalCount: "Total de pedidos demo",
      empty: "No hay pedidos sintéticos disponibles.",
    },
    triage: {
      escalationsTitle: "Escalaciones del Asesor IA",
      escalationsSubtitle: "Triaje por capa de sesión (OPEN → HANDLED | DISMISSED).",
      sessionsTitle: "Sesiones del Bot y Toma de Control Humana",
      sessionsSubtitle:
        "Bloqueo de 30m con GREATEST() y liberación auditada RELEASE. Claves opacas AES-256-GCM.",
      filterStatus: "Estado",
      filterCategory: "Categoría",
      allStatuses: "Todos los estados",
      allCategories: "Todas las categorías",
      notePlaceholder: "Nota de resolución opcional (máx. 500 caracteres)",
      markHandled: "Marcar Atendida",
      dismissEscalation: "Descartar",
      resolutionNoteLabel: "Nota",
      extend30m: "Extender +30m",
      releaseLock: "Liberar",
      lockedUntil: "Bloqueado hasta",
      unpaused: "Bot activo (sin pausa)",
      overrideExtended: "Capa EXTEND",
      overrideReleased: "Capa RELEASE",
      overrideBaseline: "Base",
      emptyEscalations: "No hay escalaciones para los filtros seleccionados.",
      emptySessions: "No se encontraron sesiones del bot.",
      leadProfileLabel: "Prospecto",
      conflictBanner: "Conflicto detectado (409) — el registro ya fue modificado.",
      actionSuccess: "Actualizado correctamente.",
    },
    deliveries: {
      title: "Auditoría de Entregas Fallidas",
      subtitle: "Resuelva errores de webhook, LLM o plantillas en su capa aislada de sesión.",
      markResolved: "Marcar Resuelta",
      resolvedLabel: "Resuelta",
      unresolvedLabel: "Pendiente",
      notePlaceholder: "Nota de resolución opcional (máx. 500 caracteres)",
      workflowLabel: "Flujo",
      nodeLabel: "Nodo",
      retriesLabel: "Reintentos",
      empty: "No hay entregas fallidas registradas.",
      actionSuccess: "Entrega fallida marcada como resuelta.",
    },
    agencies: {
      title: "Explorador de Agencias",
      subtitle: "Búsqueda sin acentos y cálculo Haversine en SQL para sucursales Shalom y Olva.",
      searchPlaceholder: "Buscar agencia, distrito, dirección o código (ej. tupac, miraflores)...",
      brandLabel: "Marca",
      allBrands: "Todas",
      missingCoords: "Sin Coordenadas",
      needsReview: "Requiere Revisión",
      includeInactive: "Incluir Inactivas",
      rankFromLabel: "Origen Haversine",
      coordPlaceholderLat: "Latitud (-90 a 90)",
      coordPlaceholderLng: "Longitud (-180 a 180)",
      applyCoords: "Ordenar por GPS",
      clearCoords: "Limpiar GPS",
      useLimaPreset: "Lima Centro",
      useTrujilloPreset: "Trujillo Plaza",
      totalMatches: "Agencias coincidentes",
      missingCoordsBadge: "Sin GPS",
      needsReviewBadge: "Requiere Revisión",
      inactiveBadge: "Inactiva",
      activeBadge: "Activa",
      distanceLabel: "km",
      noCoordsDistance: "Sin GPS",
      invalidCoordsError: "Ingrese latitud (-90..90) y longitud (-180..180) válidas.",
      empty: "No hay agencias que coincidan con los filtros actuales.",
      syncRunsTitle: "Ejecuciones de Sincronización",
      syncRunsSubtitle: "Auditorías históricas incluyendo abortos por disyuntor.",
      syncFetched: "Obtenidas",
      syncAdded: "Agregadas",
      syncUpdated: "Actualizadas",
      syncMissingStreak: "Racha faltante",
      syncAbortReason: "Motivo de aborto",
      syncEmpty: "No hay ejecuciones de sincronización registradas.",
      previousPage: "Anterior",
      nextPage: "Siguiente",
      showingRange: "Mostrando",
      ofTotal: "de",
    },
    audit: {
      title: "Registro de Auditoría de Sesión",
      subtitle: "Mutaciones de solo anexión limitadas a su sesión demo aislada.",
      close: "Cerrar",
      empty: "Aún no hay mutaciones registradas en esta sesión.",
      beforeState: "Estado Anterior",
      afterState: "Estado Posterior",
      requestId: "ID de solicitud",
      entity: "Entidad",
      countLabel: "Entradas",
    },
    payments: {
      title: "Revisión Sintética de Comprobantes",
      subtitle: "Cola aditiva en refergo_ops para Yape y Plin con control de concurrencia CAS.",
      disabledTitle: "La revisión de pagos está deshabilitada",
      disabledBody:
        "Las rutas permanecen registradas en OpenAPI 3.1 y devuelven 404 Problem Details cuando ENABLE_PAYMENT_REVIEWS=false.",
      fixtureNotice: "DATOS SINTÉTICOS DE PRUEBA — SIN PII REAL",
      verifyButton: "Verificar",
      rejectButton: "Rechazar por Fraude",
      reasonPlaceholder: "Motivo de rechazo obligatorio (1–500 caracteres)...",
      reasonRequired: "Ingrese un motivo de rechazo antes de marcar como fraude.",
      versionLabel: "Versión",
      orderLabel: "ID Pedido",
      operationCodeLabel: "Código de Operación",
      rejectionReasonLabel: "Motivo de Rechazo",
      empty: "No hay comprobantes de prueba en esta sesión.",
      actionSuccess: "Estado del comprobante actualizado.",
      conflictNote: "Versión desactualizada o transición duplicada (409 Conflict).",
    },
  },
};
