// SPDX-License-Identifier: MIT
pragma solidity 0.8.20;

interface IERC20 {
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
}

interface IPool {
    function flashLoanSimple(address receiverAddress, address asset, uint256 amount, bytes calldata params, uint16 referralCode) external;
}

/// @title ArbExecutor — Aave V3 flash-loan receiver that chains arbitrary swap calls.
/// @notice The off-chain engine pre-encodes each swap's calldata and packs them into a
///         custom `steps` blob. On the flash-loan callback the contract replays each swap,
///         routes outputs to itself, repays the loan + premium, and forwards profit to the owner.
contract ArbExecutor {
    address public owner;
    address public pool;

    event SwapStep(address indexed tokenIn, address indexed target);
    event Profit(address indexed token, uint256 amount);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    constructor(address _pool) {
        owner = msg.sender;
        pool = _pool;
    }

    function setPool(address _pool) external onlyOwner {
        pool = _pool;
    }

    /// @notice ERC-4337 smart account allowed to trigger trades (gas paid by a paymaster).
    address public operator;

    function setOperator(address _op) external onlyOwner {
        operator = _op;
    }

    /// @notice Kick off a flash loan. `steps` blob format (repeated):
    ///         [20B target router][20B tokenIn][2B callDataLen][callData...]
    ///         The final swap's output token must equal `asset` and cover amount + premium.
    function execute(address asset, uint256 amount, bytes calldata steps) external {
        require(msg.sender == owner || msg.sender == operator, "not authorized");
        require(pool != address(0), "no pool");
        IPool(pool).flashLoanSimple(address(this), asset, amount, steps, 0);
    }

    /// @dev Aave V3 callback.
    function executeOperation(address asset, uint256 amount, uint256 premium, address, bytes calldata params) external returns (bool) {
        require(msg.sender == pool, "caller not pool");
        _runSteps(params);
        uint256 owed = amount + premium;
        uint256 bal = IERC20(asset).balanceOf(address(this));
        require(bal >= owed, "insufficient repayment");
        IERC20(asset).approve(pool, owed);
        if (bal > owed) {
            IERC20(asset).transfer(owner, bal - owed);
            emit Profit(asset, bal - owed);
        }
        return true;
    }

    function _runSteps(bytes memory blob) internal {
        uint256 offset = 0;
        while (offset + 42 <= blob.length) {
            address tokenIn;
            address target;
            uint16 cdLen;
            assembly {
                tokenIn := shr(96, mload(add(add(blob, 32), offset)))
                target := shr(96, mload(add(add(blob, 32), add(offset, 20))))
                cdLen := shr(240, mload(add(add(blob, 32), add(offset, 40))))
            }
            require(offset + 42 + uint256(cdLen) <= blob.length, "step overflow");
            bytes memory cd = new bytes(cdLen);
            for (uint256 i = 0; i < cdLen; i++) {
                cd[i] = blob[offset + 42 + i];
            }
            uint256 balIn = IERC20(tokenIn).balanceOf(address(this));
            IERC20(tokenIn).approve(target, balIn);
            (bool ok, bytes memory ret) = target.call(cd);
            if (!ok) {
                // Re-propagate the inner revert reason.
                assembly {
                    revert(add(32, ret), mload(ret))
                }
            }
            emit SwapStep(tokenIn, target);
            offset += 42 + cdLen;
        }
    }

    /// @notice Owner-only rescue for tokens stuck in the contract (e.g. dust).
    function rescue(address token) external onlyOwner {
        uint256 bal = IERC20(token).balanceOf(address(this));
        if (bal > 0) IERC20(token).transfer(owner, bal);
    }
}