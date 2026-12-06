//! Synthetic UI Automation snapshot. Host COM stays behind `native_uia` and is not the VM browser path.

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UiaNode {
    pub snapshot_id: u64,
    pub node_id: u32,
    pub role: String,
    pub name: String,
    pub enabled: bool,
    pub password: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UiaError {
    Stale,
    Denied,
    Password,
}

#[derive(Debug)]
pub struct UiaSnapshot {
    pub id: u64,
    nodes: Vec<UiaNode>,
}

impl UiaSnapshot {
    pub fn synthetic() -> Self {
        Self {
            id: 1,
            nodes: vec![UiaNode {
                snapshot_id: 1,
                node_id: 1,
                role: "button".into(),
                name: "Save".into(),
                enabled: true,
                password: false,
            }],
        }
    }

    pub fn from_nodes(id: u64, nodes: Vec<UiaNode>) -> Self {
        Self { id, nodes }
    }

    pub fn nodes(&self) -> &[UiaNode] {
        &self.nodes
    }

    pub fn invoke(&self, snapshot_id: u64, node_id: u32) -> Result<&'static str, UiaError> {
        if snapshot_id != self.id {
            return Err(UiaError::Stale);
        }
        let node = self
            .nodes
            .iter()
            .find(|n| n.node_id == node_id)
            .ok_or(UiaError::Stale)?;
        if node.password {
            return Err(UiaError::Password);
        }
        if !node.enabled {
            return Err(UiaError::Denied);
        }
        Ok("invoked")
    }
}

/// Feature gate. Off unless the host is built with `--features native_uia`.
pub fn native_uia_compiled() -> bool {
    cfg!(feature = "native_uia")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_stale_and_password() {
        let snap = UiaSnapshot::synthetic();
        assert_eq!(snap.invoke(1, 1).unwrap(), "invoked");
        assert_eq!(snap.invoke(9, 1).unwrap_err(), UiaError::Stale);
        let locked = UiaSnapshot {
            id: 2,
            nodes: vec![UiaNode {
                snapshot_id: 2,
                node_id: 4,
                role: "edit".into(),
                name: "Password".into(),
                enabled: true,
                password: true,
            }],
        };
        assert_eq!(locked.invoke(2, 4).unwrap_err(), UiaError::Password);
        let _ = native_uia_compiled();
    }
}
