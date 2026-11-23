// Solidity source for ArbExecutor v2. Compiled in-browser (see src/lib/solc/compiler.js) — no Remix needed.
// Atomic: flash-loan -> 2..4 swaps -> repay -> pay profit in ONE transaction. Any hop under its minOut, or a final
// balance under debt + minProfit, reverts the whole thing so a losing trade can never settle.
export const SOLC_VERSION = 'soljson-v0.8.24+commit.e11b9ed9.js';
export const CONTRACT_NAME = 'ArbExecutor';

export const ARB_EXECUTOR_SOURCE = `// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface IERC20 {
    function balanceOf(address account) external view returns (uint256);
    function allowance(address owner, address spender) external view returns (uint256);
}

interface IBalancerVault {
    function flashLoan(address recipient, address[] calldata tokens, uint256[] calldata amounts, bytes calldata userData) external;
}

interface IAavePool {
    function flashLoanSimple(address receiverAddress, address asset, uint256 amount, bytes calldata params, uint16 referralCode) external;
}

interface IUniV2Router {
    function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, uint256 deadline) external returns (uint256[] memory amounts);
}

interface ICamelotRouter {
    function swapExactTokensForTokensSupportingFeeOnTransferTokens(uint256 amountIn, uint256 amountOutMin, address[] calldata path, address to, address referrer, uint256 deadline) external;
}

interface IV3Router02 {
    struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}

interface IV3RouterWithDeadline {
    struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256 amountOut);
}

interface ISolidlyRouter {
    struct Route { address from; address to; bool stable; address factory; }
    function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, Route[] calldata routes, address to, uint256 deadline) external returns (uint256[] memory amounts);
}

contract ArbExecutor {
    struct Step {
        uint8 kind;       // 0 UniV2 router | 1 UniV3 SwapRouter02 | 2 UniV3 router with deadline | 3 Solidly router | 4 Camelot router
        address router;
        address tokenIn;
        address tokenOut;
        uint24 fee;
        bool stable;
        address factory;
        uint256 minOut;
    }

    address public owner;
    address public operator;
    address public profitReceiver;
    address public immutable aavePool;
    address public immutable balancerVault;

    bytes32 private pendingHash;
    uint256 private locked = 1;

    event ArbExecuted(address indexed asset, uint256 amount, uint256 profit, uint8 provider);
    event OwnerChanged(address indexed owner);
    event OperatorChanged(address indexed operator);
    event ProfitReceiverChanged(address indexed receiver);

    error NotAuthorized();
    error InvalidCallback();
    error InvalidRoute();
    error ProviderUnavailable();
    error Reentrancy();
    error TokenCallFailed(address token);
    error HopSlippage(uint256 hop, uint256 amountOut, uint256 minOut);
    error Unprofitable(uint256 finalBalance, uint256 debt, uint256 minProfit);

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotAuthorized();
        _;
    }

    constructor(address _owner, address _aavePool, address _balancerVault, address _profitReceiver) {
        require(_owner != address(0), "owner");
        owner = _owner;
        aavePool = _aavePool;
        balancerVault = _balancerVault;
        profitReceiver = _profitReceiver == address(0) ? _owner : _profitReceiver;
    }

    function setOperator(address newOperator) external onlyOwner {
        operator = newOperator;
        emit OperatorChanged(newOperator);
    }

    function setProfitReceiver(address receiver) external onlyOwner {
        require(receiver != address(0), "receiver");
        profitReceiver = receiver;
        emit ProfitReceiverChanged(receiver);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "owner");
        owner = newOwner;
        emit OwnerChanged(newOwner);
    }

    function rescue(address token, address to, uint256 amount) external onlyOwner {
        _safeTransfer(token, to, amount);
    }

    /// @param provider 0 = Balancer V2 vault, 1 = Aave V3 pool
    /// @param minProfit profit (in asset units) that must remain after repaying the loan, else revert
    function execute(uint8 provider, address asset, uint256 amount, uint256 minProfit, Step[] calldata steps) external {
        if (msg.sender != owner && msg.sender != operator) revert NotAuthorized();
        if (locked != 1) revert Reentrancy();
        locked = 2;
        _validate(asset, amount, steps);
        bytes memory payload = abi.encode(asset, amount, minProfit, steps);
        pendingHash = keccak256(payload);
        if (provider == 0) {
            if (balancerVault == address(0)) revert ProviderUnavailable();
            address[] memory tokens = new address[](1);
            uint256[] memory amounts = new uint256[](1);
            tokens[0] = asset;
            amounts[0] = amount;
            IBalancerVault(balancerVault).flashLoan(address(this), tokens, amounts, payload);
        } else if (provider == 1) {
            if (aavePool == address(0)) revert ProviderUnavailable();
            IAavePool(aavePool).flashLoanSimple(address(this), asset, amount, payload, 0);
        } else {
            revert ProviderUnavailable();
        }
        pendingHash = bytes32(0);
        locked = 1;
    }

    function receiveFlashLoan(address[] calldata, uint256[] calldata amounts, uint256[] calldata feeAmounts, bytes calldata userData) external {
        if (msg.sender != balancerVault || pendingHash == bytes32(0) || keccak256(userData) != pendingHash) revert InvalidCallback();
        pendingHash = bytes32(0);
        (address asset, uint256 amount, uint256 minProfit, Step[] memory steps) = abi.decode(userData, (address, uint256, uint256, Step[]));
        uint256 debt = amounts[0] + feeAmounts[0];
        uint256 profit = _runAndSettle(asset, amount, debt, minProfit, steps);
        _safeTransfer(asset, balancerVault, debt);
        _safeTransfer(asset, profitReceiver, profit);
        emit ArbExecuted(asset, amount, profit, 0);
    }

    function executeOperation(address asset, uint256 amount, uint256 premium, address initiator, bytes calldata params) external returns (bool) {
        if (msg.sender != aavePool || initiator != address(this) || pendingHash == bytes32(0) || keccak256(params) != pendingHash) revert InvalidCallback();
        pendingHash = bytes32(0);
        (, , uint256 minProfit, Step[] memory steps) = abi.decode(params, (address, uint256, uint256, Step[]));
        uint256 debt = amount + premium;
        uint256 profit = _runAndSettle(asset, amount, debt, minProfit, steps);
        _safeApprove(asset, aavePool, debt);
        _safeTransfer(asset, profitReceiver, profit);
        emit ArbExecuted(asset, amount, profit, 1);
        return true;
    }

    function _validate(address asset, uint256 amount, Step[] calldata steps) private pure {
        uint256 n = steps.length;
        if (amount == 0 || n < 2 || n > 4 || steps[0].tokenIn != asset || steps[n - 1].tokenOut != asset) revert InvalidRoute();
        for (uint256 i = 0; i < n; i++) {
            if (steps[i].router == address(0) || steps[i].tokenIn == steps[i].tokenOut || steps[i].kind > 4) revert InvalidRoute();
            if (i + 1 < n && (steps[i].tokenOut != steps[i + 1].tokenIn || steps[i].tokenOut == asset)) revert InvalidRoute();
        }
    }

    function _runAndSettle(address asset, uint256 amount, uint256 debt, uint256 minProfit, Step[] memory steps) private returns (uint256 profit) {
        uint256 reserve = IERC20(asset).balanceOf(address(this)) - amount;
        uint256 amt = amount;
        for (uint256 i = 0; i < steps.length; i++) {
            amt = _swap(steps[i], amt, i);
        }
        uint256 finalBalance = IERC20(asset).balanceOf(address(this)) - reserve;
        if (finalBalance < debt + minProfit) revert Unprofitable(finalBalance, debt, minProfit);
        profit = finalBalance - debt;
    }

    function _swap(Step memory s, uint256 amountIn, uint256 hop) private returns (uint256 amountOut) {
        uint256 before = IERC20(s.tokenOut).balanceOf(address(this));
        _safeApprove(s.tokenIn, s.router, amountIn);
        if (s.kind == 0 || s.kind == 4) {
            address[] memory path = new address[](2);
            path[0] = s.tokenIn;
            path[1] = s.tokenOut;
            if (s.kind == 0) {
                IUniV2Router(s.router).swapExactTokensForTokens(amountIn, s.minOut, path, address(this), block.timestamp);
            } else {
                ICamelotRouter(s.router).swapExactTokensForTokensSupportingFeeOnTransferTokens(amountIn, s.minOut, path, address(this), address(0), block.timestamp);
            }
        } else if (s.kind == 1) {
            IV3Router02(s.router).exactInputSingle(IV3Router02.ExactInputSingleParams({
                tokenIn: s.tokenIn, tokenOut: s.tokenOut, fee: s.fee, recipient: address(this),
                amountIn: amountIn, amountOutMinimum: s.minOut, sqrtPriceLimitX96: 0
            }));
        } else if (s.kind == 2) {
            IV3RouterWithDeadline(s.router).exactInputSingle(IV3RouterWithDeadline.ExactInputSingleParams({
                tokenIn: s.tokenIn, tokenOut: s.tokenOut, fee: s.fee, recipient: address(this), deadline: block.timestamp,
                amountIn: amountIn, amountOutMinimum: s.minOut, sqrtPriceLimitX96: 0
            }));
        } else {
            ISolidlyRouter.Route[] memory routes = new ISolidlyRouter.Route[](1);
            routes[0] = ISolidlyRouter.Route({ from: s.tokenIn, to: s.tokenOut, stable: s.stable, factory: s.factory });
            ISolidlyRouter(s.router).swapExactTokensForTokens(amountIn, s.minOut, routes, address(this), block.timestamp);
        }
        amountOut = IERC20(s.tokenOut).balanceOf(address(this)) - before;
        if (amountOut < s.minOut) revert HopSlippage(hop, amountOut, s.minOut);
    }

    function _safeApprove(address token, address spender, uint256 value) private {
        if (IERC20(token).allowance(address(this), spender) != 0) _call(token, abi.encodeWithSelector(0x095ea7b3, spender, uint256(0)));
        if (value != 0) _call(token, abi.encodeWithSelector(0x095ea7b3, spender, value));
    }

    function _safeTransfer(address token, address to, uint256 value) private {
        if (value != 0) _call(token, abi.encodeWithSelector(0xa9059cbb, to, value));
    }

    function _call(address token, bytes memory data) private {
        (bool ok, bytes memory ret) = token.call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TokenCallFailed(token);
    }
}
`;

export const COMPILER_SETTINGS = {
  optimizer: { enabled: true, runs: 200 },
  evmVersion: 'shanghai',
  outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } }
};