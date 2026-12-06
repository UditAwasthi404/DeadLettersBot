use agentos_shared::PermissionLevel;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CatalogTool {
    pub name: &'static str,
    pub permission_level: PermissionLevel,
}

/// Names + permission levels from TypeScript `STATIC_CATALOG` (descriptions stay in TS until inference ports).
pub const STATIC_CATALOG: &[CatalogTool] = &[
    CatalogTool {
        name: "CompleteSkillStep",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "ConnectorCall",
        permission_level: PermissionLevel::RequireApproval,
    },
    CatalogTool {
        name: "MCPCall",
        permission_level: PermissionLevel::RequireApproval,
    },
    CatalogTool {
        name: "SendToAgent",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "CreateSubagent",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "GetSubagentStatus",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "CancelSubagent",
        permission_level: PermissionLevel::Notify,
    },
    CatalogTool {
        name: "SteerSubagent",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "ReadMemory",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "WriteMemory",
        permission_level: PermissionLevel::Notify,
    },
    CatalogTool {
        name: "DeleteMemory",
        permission_level: PermissionLevel::Notify,
    },
    CatalogTool {
        name: "SendToUser",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "ReadFile",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "WriteFile",
        permission_level: PermissionLevel::Notify,
    },
    CatalogTool {
        name: "AppendFile",
        permission_level: PermissionLevel::Notify,
    },
    CatalogTool {
        name: "DeleteFile",
        permission_level: PermissionLevel::RequireApproval,
    },
    CatalogTool {
        name: "ListDirectory",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "RunShell",
        permission_level: PermissionLevel::RequireApproval,
    },
    CatalogTool {
        name: "RequestLocalExec",
        permission_level: PermissionLevel::RequireApproval,
    },
    CatalogTool {
        name: "Computer",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "BrowserNavigate",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "BrowserClick",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "BrowserType",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "BrowserScreenshot",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "BrowserExtractContent",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "BrowserScroll",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "BrowserWaitForElement",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "BrowserEvaluate",
        permission_level: PermissionLevel::RequireApproval,
    },
    CatalogTool {
        name: "SearchWeb",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "FetchURL",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "SecureHandoff",
        permission_level: PermissionLevel::SecureHandoff,
    },
    CatalogTool {
        name: "GetDynamicTools",
        permission_level: PermissionLevel::AlwaysAllow,
    },
    CatalogTool {
        name: "CallDynamicTool",
        permission_level: PermissionLevel::RequireApproval,
    },
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_covers_core_tools() {
        assert!(STATIC_CATALOG.iter().any(|t| t.name == "Computer"));
        assert!(STATIC_CATALOG.iter().any(|t| t.name == "SecureHandoff"));
        assert_eq!(STATIC_CATALOG.len(), 33);
    }
}
